//! Reads Claude Code's JSONL transcripts (`~/.claude/projects/**.jsonl`).
//!
//! - Sums token usage (assistant `message.usage`, deduplicated by message id
//!   since one response is logged once per content block): today's totals by
//!   kind, tokens and responses per day for the last 7 days, and the last 5h.
//! - Derives a best-effort session status for sessions that aren't reported by
//!   hooks (e.g. before the integration is installed).
//!
//! Files are read incrementally from the last offset, so each scan only parses
//! newly appended lines.

use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, UNIX_EPOCH};

use chrono::{DateTime, Days, Local, NaiveDate};
use serde_json::Value;

use super::activity::{self, Activity};
use super::integration::claude_dir;
use super::{Ctx, DayUsage, Source, Status, TokenStats, Usage, now_ms, project_name};

const SCAN_EVERY: Duration = Duration::from_secs(3);
/// A transcript with no new message for this long can't be "working" anymore.
const WORKING_WINDOW_MS: u64 = 60_000;
/// Only surface transcript-derived sessions active this recently.
const RECENT_MS: u64 = 30 * 60_000;
/// Days in the usage chart, today included.
const DAYS: usize = 7;
const FIVE_HOURS_MS: u64 = 5 * 3600 * 1000;

/// How the last turn ended, as logged in the transcript.
#[derive(Clone, Copy)]
struct TurnEnd {
    /// Activity kind: "done", "failed" or "interrupted".
    kind: &'static str,
    at: u64,
}

#[derive(Default)]
struct FileState {
    offset: u64,
    session_id: String,
    cwd: String,
    end: Option<TurnEnd>,
    /// Latest message timestamp. Not the file mtime: Claude Code keeps
    /// appending untimestamped bookkeeping lines to idle sessions.
    last_ts: u64,
    turn_started_at: Option<u64>,
    activity: Option<Activity>,
}

/// Usage counters for the current 7-day window.
struct Totals {
    /// First day of the window (6 days before today).
    first_day: NaiveDate,
    today: NaiveDate,
    /// `"{msg_id}:{req_id}" -> (input, output, cache_read, cache_write, finished)`.
    seen: HashMap<String, (u64, u64, u64, u64, bool)>,
    today_tokens: TokenStats,
    daily: [(u64, u64); DAYS],
    /// `(timestamp, tokens)` of the last 5 hours.
    recent: VecDeque<(u64, u64)>,
}

impl Totals {
    fn new(today: NaiveDate) -> Self {
        Self {
            first_day: today
                .checked_sub_days(Days::new(DAYS as u64 - 1))
                .unwrap_or(today),
            today,
            seen: HashMap::new(),
            today_tokens: TokenStats::default(),
            daily: [(0, 0); DAYS],
            recent: VecDeque::new(),
        }
    }

    fn usage(&mut self, now: u64) -> Usage {
        let horizon = now.saturating_sub(FIVE_HOURS_MS);
        let mut entries: Vec<_> = self
            .recent
            .drain(..)
            .filter(|(t, _)| *t >= horizon)
            .collect();
        entries.sort_by_key(|(t, _)| *t);
        self.recent = entries.into();
        Usage {
            daily: self
                .daily
                .iter()
                .enumerate()
                .map(|(i, (tokens, responses))| DayUsage {
                    date: self
                        .first_day
                        .checked_add_days(Days::new(i as u64))
                        .unwrap_or(self.first_day)
                        .format("%Y-%m-%d")
                        .to_string(),
                    tokens: *tokens,
                    responses: *responses,
                })
                .collect(),
            last5h_tokens: self.recent.iter().map(|(_, n)| n).sum(),
        }
    }
}

pub fn scan_loop(ctx: Ctx) {
    let mut files: HashMap<PathBuf, FileState> = HashMap::new();
    let mut totals = Totals::new(Local::now().date_naive());

    loop {
        if !ctx.is_enabled() {
            std::thread::sleep(SCAN_EVERY);
            continue;
        }
        let today = Local::now().date_naive();
        if today != totals.today {
            // New day: the window moves, so recount it from scratch.
            files.clear();
            totals = Totals::new(today);
        }
        let horizon = midnight_ms(totals.first_day);

        let mut paths = Vec::new();
        collect_jsonl(&claude_dir().join("projects"), 0, &mut paths);
        for path in paths {
            let Ok(meta) = std::fs::metadata(&path) else {
                continue;
            };
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            if mtime < horizon {
                continue;
            }
            let st = files.entry(path.clone()).or_default();
            if meta.len() < st.offset {
                st.offset = 0; // rewritten
            }
            if meta.len() > st.offset {
                read_new_lines(&path, st, &mut totals);
            }
        }

        {
            let usage = totals.usage(now_ms());
            let mut store = ctx.store.lock().unwrap();
            store.tokens_today = totals.today_tokens.clone();
            store.usage = usage;
            apply_sessions(&mut store, &files);
        }
        ctx.publish();
        std::thread::sleep(SCAN_EVERY);
    }
}

/// The text of the last assistant reply in a transcript (its tail is enough).
pub fn last_reply(path: &Path) -> Option<String> {
    last_text(path, "assistant")
}

/// The last thing the user typed (not tool results, commands or reminders).
pub fn last_prompt(path: &Path) -> Option<String> {
    last_text(path, "user").filter(|t| !t.trim_start().starts_with('<'))
}

fn last_text(path: &Path, role: &str) -> Option<String> {
    const TAIL: u64 = 512 * 1024;
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    file.seek(SeekFrom::Start(len.saturating_sub(TAIL))).ok()?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).ok()?;
    buf.split(|&b| b == b'\n').rev().find_map(|line| {
        let v: Value = serde_json::from_slice(line).ok()?;
        if v["type"] != role || v["isMeta"] == true {
            return None;
        }
        let content = &v["message"]["content"];
        let text = match content.as_str() {
            Some(s) => s.to_string(),
            None => content
                .as_array()?
                .iter()
                .filter(|b| b["type"] == "text")
                .filter_map(|b| b["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n"),
        };
        (!text.trim().is_empty()).then_some(text)
    })
}

fn collect_jsonl(dir: &Path, depth: u8, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        match entry.file_type() {
            Ok(t) if t.is_dir() && depth < 3 => collect_jsonl(&path, depth + 1, out),
            Ok(t) if t.is_file() && path.extension().is_some_and(|e| e == "jsonl") => {
                out.push(path)
            }
            _ => {}
        }
    }
}

fn midnight_ms(day: NaiveDate) -> u64 {
    day.and_hms_opt(0, 0, 0)
        .and_then(|d| d.and_local_timezone(Local).earliest())
        .map(|d| d.timestamp_millis().max(0) as u64)
        .unwrap_or(0)
}

fn read_new_lines(path: &Path, st: &mut FileState, totals: &mut Totals) {
    let Ok(mut file) = File::open(path) else {
        return;
    };
    const MAX_READ_BYTES: u64 = 16 * 1024 * 1024;
    loop {
        if file.seek(SeekFrom::Start(st.offset)).is_err() {
            return;
        }
        let mut buf = Vec::new();
        if (&mut file)
            .take(MAX_READ_BYTES)
            .read_to_end(&mut buf)
            .is_err()
        {
            return;
        }
        if buf.is_empty() {
            break;
        }
        // Only consume complete lines; a partially written one is read next time.
        let Some(last_nl) = buf.iter().rposition(|&b| b == b'\n') else {
            return;
        };
        st.offset += last_nl as u64 + 1;

        for line in buf[..last_nl].split(|&b| b == b'\n') {
            let Ok(v) = serde_json::from_slice::<Value>(line) else {
                continue;
            };
            process_line(&v, st, totals);
        }
        if (buf.len() as u64) < MAX_READ_BYTES {
            break;
        }
    }
}

fn process_line(v: &Value, st: &mut FileState, totals: &mut Totals) {
    if st.session_id.is_empty()
        && let Some(id) = v["sessionId"].as_str()
    {
        st.session_id = id.to_string();
    }
    if let Some(cwd) = v["cwd"].as_str() {
        st.cwd = cwd.to_string();
    }
    let ts = v["timestamp"]
        .as_str()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|d| d.with_timezone(&Local));
    let ts_ms = ts.map(|d| d.timestamp_millis().max(0) as u64);
    if let Some(ms) = ts_ms {
        st.last_ts = st.last_ts.max(ms);
    }

    match v["type"].as_str() {
        Some("assistant") => {
            let msg = &v["message"];
            let usage = &msg["usage"];
            let finished = matches!(
                msg["stop_reason"].as_str(),
                Some("end_turn" | "stop_sequence" | "refusal")
            );
            if usage.is_object()
                && let Some(ts) = ts
            {
                count_usage(
                    totals,
                    v,
                    usage,
                    ts.date_naive(),
                    ts_ms.unwrap_or(0),
                    finished,
                );
            }
            // Errors (auth, network, overload…) are logged as a synthetic
            // assistant message, and no Stop hook fires for them.
            let kind = if v["isApiErrorMessage"].as_bool().unwrap_or(false) {
                Some("failed")
            } else {
                finished.then_some("done")
            };
            st.end = kind.map(|kind| TurnEnd {
                kind,
                at: ts_ms.unwrap_or(st.last_ts),
            });
            if let Some(tool) = msg["content"]
                .as_array()
                .and_then(|c| c.iter().rev().find(|b| b["type"] == "tool_use"))
            {
                st.activity = Some(activity::describe(
                    tool["name"].as_str().unwrap_or(""),
                    &tool["input"],
                ));
            } else if st.end.is_none() {
                st.activity = Some(Activity::thinking());
            }
        }
        Some("user") => {
            let content = &v["message"]["content"];
            let texts: Vec<&str> = match content {
                Value::String(s) => vec![s.as_str()],
                Value::Array(blocks) => blocks
                    .iter()
                    .filter(|b| b["type"] == "text")
                    .filter_map(|b| b["text"].as_str())
                    .collect(),
                _ => vec![],
            };
            // Esc mid-turn: logged as a user message, no Stop hook either.
            if texts
                .iter()
                .any(|t| t.starts_with("[Request interrupted by user"))
            {
                st.end = Some(TurnEnd {
                    kind: "interrupted",
                    at: ts_ms.unwrap_or(st.last_ts),
                });
                return;
            }
            st.end = None;
            // A plain-text user message (not a tool result) starts a new turn.
            if !texts.is_empty() && !v["isMeta"].as_bool().unwrap_or(false) {
                st.turn_started_at = ts_ms;
                st.activity = Some(Activity::thinking());
            }
        }
        _ => {}
    }
}

fn count_usage(
    totals: &mut Totals,
    v: &Value,
    usage: &Value,
    day: NaiveDate,
    ts_ms: u64,
    finished: bool,
) {
    let Some(index) = day
        .signed_duration_since(totals.first_day)
        .num_days()
        .try_into()
        .ok()
        .filter(|&i: &usize| i < DAYS)
    else {
        return;
    };
    let n = |k: &str| usage[k].as_u64().unwrap_or(0);
    let (input, output, cache_read, cache_write) = (
        n("input_tokens"),
        n("output_tokens"),
        n("cache_read_input_tokens"),
        n("cache_creation_input_tokens"),
    );
    let msg_id = v["message"]["id"].as_str().unwrap_or("");
    let req_id = v["requestId"].as_str().unwrap_or("");
    let (d_in, d_out, d_cr, d_cw, d_resp, d_msg) = if !msg_id.is_empty() || !req_id.is_empty() {
        let key = format!("{msg_id}:{req_id}");
        let prev = totals.seen.entry(key).or_insert((0, 0, 0, 0, false));
        let first_seen = *prev == (0, 0, 0, 0, false);
        let d_in = input.saturating_sub(prev.0);
        let d_out = output.saturating_sub(prev.1);
        let d_cr = cache_read.saturating_sub(prev.2);
        let d_cw = cache_write.saturating_sub(prev.3);
        let d_resp = u64::from(finished && !prev.4);
        prev.0 = prev.0.max(input);
        prev.1 = prev.1.max(output);
        prev.2 = prev.2.max(cache_read);
        prev.3 = prev.3.max(cache_write);
        prev.4 |= finished;
        (d_in, d_out, d_cr, d_cw, d_resp, u64::from(first_seen))
    } else {
        (input, output, cache_read, cache_write, u64::from(finished), 1)
    };
    let all = d_in + d_out + d_cr + d_cw;
    if all == 0 && d_resp == 0 && d_msg == 0 {
        return;
    }
    totals.daily[index].0 += all;
    // A response is a finished turn, not every tool-calling step.
    totals.daily[index].1 += d_resp;
    if all > 0 && now_ms().saturating_sub(ts_ms) < FIVE_HOURS_MS {
        totals.recent.push_back((ts_ms, all));
    }
    if day == totals.today {
        let t = &mut totals.today_tokens;
        t.input += d_in;
        t.output += d_out;
        t.cache_read += d_cr;
        t.cache_write += d_cw;
        t.messages += d_msg;
    }
}

fn apply_sessions(store: &mut super::Store, files: &HashMap<PathBuf, FileState>) {
    let now = now_ms();
    for (path, st) in files {
        let is_subagent = path.components().any(|c| c.as_os_str() == "subagents");
        if is_subagent || st.session_id.is_empty() || now.saturating_sub(st.last_ts) > RECENT_MS {
            continue;
        }
        if let Some(s) = store.sessions.get_mut(&st.session_id)
            && s.prompt.is_none()
        {
            s.prompt = last_prompt(path).map(|p| super::hooks::preview(&p));
        }
        if let Some(s) = store.sessions.get_mut(&st.session_id)
            && s.source == Source::Hooks
        {
            // Hooks are authoritative, except for turns that end without a
            // Stop hook (API errors, Esc): trust the transcript for those.
            if let Some(end) = st.end
                && matches!(s.status, Status::Working | Status::Waiting)
                && end.at > s.last_event_at
            {
                s.status = end_status(end);
                s.activity = Some(Activity::new(end.kind));
                s.tool = None;
                s.finished_at = Some(end.at);
                s.last_event_at = end.at;
            }
            continue;
        }
        let (status, activity) = if let Some(end) = st.end {
            (end_status(end), Some(Activity::new(end.kind)))
        } else if now.saturating_sub(st.last_ts) < WORKING_WINDOW_MS {
            (Status::Working, st.activity.clone())
        } else {
            (Status::Idle, None)
        };

        let s = store.session(&st.session_id, &st.cwd);
        if s.project.is_empty() {
            s.project = project_name(&st.cwd);
        }
        if s.prompt.is_none() {
            s.prompt = last_prompt(path).map(|p| super::hooks::preview(&p));
        }
        s.source = Source::Transcript;
        s.status = status;
        s.activity = activity;
        s.turn_started_at = st.turn_started_at;
        s.finished_at = st.end.map(|e| e.at);
        s.last_event_at = st.last_ts;
    }
}

fn end_status(end: TurnEnd) -> Status {
    if end.kind == "interrupted" {
        Status::Idle
    } else {
        Status::Done
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn streamed_assistant_chunks_accumulate_final_tokens_and_responses() {
        let today = Local::now().date_naive();
        let mut totals = Totals::new(today);
        let mut st = FileState::default();
        let ts = chrono::Utc::now().to_rfc3339();

        // First streamed chunk: stop_reason null, partial output_tokens = 12.
        let chunk1 = json!({
            "type": "assistant",
            "timestamp": ts,
            "requestId": "req_1",
            "message": {
                "id": "msg_1",
                "stop_reason": null,
                "usage": {
                    "input_tokens": 100,
                    "output_tokens": 12,
                    "cache_read_input_tokens": 500,
                    "cache_creation_input_tokens": 20
                },
                "content": [{ "type": "text", "text": "Hello" }]
            }
        });
        // Final streamed chunk for the same message: stop_reason end_turn, output_tokens = 85.
        let chunk2 = json!({
            "type": "assistant",
            "timestamp": ts,
            "requestId": "req_1",
            "message": {
                "id": "msg_1",
                "stop_reason": "end_turn",
                "usage": {
                    "input_tokens": 100,
                    "output_tokens": 85,
                    "cache_read_input_tokens": 500,
                    "cache_creation_input_tokens": 20
                },
                "content": [{ "type": "text", "text": "Hello world" }]
            }
        });

        process_line(&chunk1, &mut st, &mut totals);
        process_line(&chunk2, &mut st, &mut totals);

        assert_eq!(totals.today_tokens.input, 100);
        assert_eq!(totals.today_tokens.output, 85);
        assert_eq!(totals.today_tokens.cache_read, 500);
        assert_eq!(totals.today_tokens.cache_write, 20);
        assert_eq!(totals.today_tokens.messages, 1);
        assert_eq!(totals.daily[DAYS - 1], (705, 1));
    }
}
