//! Quota, live sessions and tokens integration with Antigravity.
//! Its CSRF token stays in this process and is never published to the UI.
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, UNIX_EPOCH};

use chrono::{DateTime, Local, NaiveDate, TimeZone};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::Manager;

use super::Provider;
use super::activities::{self, Activity as PopActivity, GREEN};
use super::claude::activity::Activity;
use super::claude::{Status, TokenStats, preview, vscode_url};
use super::now_ms;
use crate::hub::Hub;
use crate::i18n;
use crate::settings::Settings;

/// Poll interval while the quota can be read.
const CONNECTED_POLL: Duration = Duration::from_secs(60);
/// Poll interval while waiting for the app (cheap: PowerShell only runs once its server is up).
const DISCONNECTED_POLL: Duration = Duration::from_secs(15);
/// Antigravity's exe, `null` for the default install. Set from the settings window
/// (`AntigravitySettings`) through the `setExe` action.
const EXE_KEY: &str = "agents.antigravityExe";
const LANGUAGE_SERVERS: [&str; 2] = ["language_server_windows_x64", "language_server"];

const RECENT_SESSION_MS: u64 = 2 * 3600 * 1000;
const MAX_SESSIONS: usize = 8;

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub project: String,
    pub cwd: String,
    pub status: Status,
    pub activity: Option<Activity>,
    pub turn_started_at: Option<u64>,
    pub finished_at: Option<u64>,
    pub last_event_at: u64,
    pub model: Option<String>,
    pub context_pct: Option<f64>,
    pub summary: Option<String>,
    pub prompt: Option<String>,
}

#[derive(Clone, Deserialize)]
struct LocalServer {
    port: u16,
    csrf: String,
}

/// The default per-user install.
fn default_executable() -> PathBuf {
    let local = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default());
    let ide_path = local.join("Programs").join("Antigravity IDE").join("Antigravity IDE.exe");
    if ide_path.is_file() {
        return ide_path;
    }
    local.join("Programs").join("Antigravity").join("Antigravity.exe")
}

/// The exe set in the settings, else the default install.
fn executable(hub: &Hub) -> PathBuf {
    hub.app()
        .state::<Settings>()
        .get(EXE_KEY)
        .and_then(|v| {
            v.as_str()
                .filter(|s| !s.trim().is_empty())
                .map(PathBuf::from)
        })
        .unwrap_or_else(default_executable)
}

/// Language servers running from Antigravity's install folder, found by name in
/// the process list: no other process is inspected.
fn language_servers(exe: &Path) -> Vec<u32> {
    let Some(dir) = exe.parent().map(|d| d.to_string_lossy().to_lowercase()) else {
        return vec![];
    };
    LANGUAGE_SERVERS
        .iter()
        .flat_map(|stem| super::process::processes_named(stem))
        .filter(|(_, path)| path.to_string_lossy().to_lowercase().starts_with(&dir))
        .map(|(pid, _)| pid)
        .take(8)
        .collect()
}

/// Ports and CSRF tokens of these language servers (read from their command lines).
#[cfg(windows)]
fn discover(pids: &[u32]) -> Vec<LocalServer> {
    use std::io::Read;
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::time::Instant;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const TIMEOUT: Duration = Duration::from_secs(8);
    if pids.is_empty() {
        return vec![];
    }
    let pids = pids
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",");
    let script = format!(
        r#"$ErrorActionPreference='Stop'; $items=@(); foreach($id in @({pids})) {{ $p=Get-CimInstance Win32_Process -Filter "ProcessId=$id"; if($p) {{ $m=[regex]::Match([string]$p.CommandLine,'--csrf_token(?:=|\s+)(?:"([^"]+)"|\x27([^\x27]+)\x27|([^\s"\x27]+))'); $csrf=@($m.Groups[1].Value,$m.Groups[2].Value,$m.Groups[3].Value | Where-Object {{ $_ }})[0]; if($csrf) {{ Get-NetTCPConnection -State Listen -OwningProcess $id -ErrorAction SilentlyContinue | Where-Object {{$_.LocalAddress -eq '127.0.0.1'}} | ForEach-Object {{ $items += @{{port=$_.LocalPort;csrf=$csrf}} }} }} }} }}; ConvertTo-Json -InputObject @($items) -Compress"#
    );
    let shell = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_default())
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let Ok(mut child) = Command::new(shell)
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
    else {
        return vec![];
    };
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(None) if started.elapsed() < TIMEOUT => {
                std::thread::sleep(Duration::from_millis(100))
            }
            Ok(Some(_)) => return vec![],
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return vec![];
            }
        }
    }
    let mut output = String::new();
    if let Some(stdout) = child.stdout.take() {
        let _ = stdout.take(16 * 1024).read_to_string(&mut output);
    }
    serde_json::from_str::<Vec<LocalServer>>(output.trim_start_matches('\u{feff}').trim())
        .unwrap_or_default()
        .into_iter()
        .filter(|s| s.port > 0 && !s.csrf.is_empty())
        .take(8)
        .collect()
}

#[cfg(not(windows))]
fn discover(_pids: &[u32]) -> Vec<LocalServer> {
    vec![]
}

fn parse_limits(payload: &Value) -> Vec<Value> {
    let Some(groups) = payload
        .pointer("/response/groups")
        .and_then(Value::as_array)
    else {
        return vec![];
    };
    let mut limits = vec![];
    for (i, group) in groups.iter().take(8).enumerate() {
        let label = group["displayName"].as_str().unwrap_or("Antigravity");
        let Some(buckets) = group["buckets"].as_array() else {
            continue;
        };
        for bucket in buckets.iter().take(8) {
            let Some(remaining) = bucket["remainingFraction"]
                .as_f64()
                .filter(|r| (0.0..=1.0).contains(r))
            else {
                continue;
            };
            let window = bucket["window"].as_str().unwrap_or("quota");
            let resets_at = bucket["resetTime"]
                .as_str()
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|d| d.timestamp_millis());
            limits.push(json!({
                "id": format!("antigravity-{i}-{window}"),
                "label": label,
                "window": window,
                "usedPct": (1.0 - remaining) * 100.0,
                "resetsAt": resets_at,
            }));
        }
    }
    limits
}

/// The server's quota limits; `None` when it can't be read or has none.
fn quota(server: &LocalServer) -> Option<Vec<Value>> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(3)))
        .build()
        .into();
    let url = format!(
        "http://127.0.0.1:{}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary",
        server.port
    );
    let mut response = agent
        .post(&url)
        .header("x-codeium-csrf-token", &server.csrf)
        .header("Connect-Protocol-Version", "1")
        .header("Content-Type", "application/json")
        .send(b"{}")
        .ok()?;
    let body = response
        .body_mut()
        .with_config()
        .limit(512 * 1024)
        .read_to_string()
        .ok()?;
    let limits = parse_limits(&serde_json::from_str(&body).ok()?);
    (!limits.is_empty()).then_some(limits)
}

fn brain_dir() -> PathBuf {
    PathBuf::from(std::env::var_os("USERPROFILE").unwrap_or_default())
        .join(".gemini")
        .join("antigravity")
        .join("brain")
}

fn file_name(path: &str) -> String {
    let clean = path.trim_matches('"').trim_matches('\'');
    Path::new(clean)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| clean.to_string())
}

fn clean_prompt(content: &str) -> String {
    if let Some(start) = content.find("<USER_REQUEST>") {
        let rest = &content[start + "<USER_REQUEST>".len()..];
        if let Some(end) = rest.find("</USER_REQUEST>") {
            return rest[..end].trim().to_string();
        }
    }
    content.lines().next().unwrap_or(content).trim().to_string()
}

fn extract_workspace(text: &str) -> Option<(String, String)> {
    if let Some(pos) = text.find("Active Workspaces:") {
        let rest = &text[pos + "Active Workspaces:".len()..];
        for line in rest.lines() {
            let trimmed = line.trim().trim_start_matches('-').trim();
            if !trimmed.is_empty() && (trimmed.contains('\\') || trimmed.contains('/')) {
                let name = Path::new(trimmed)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| trimmed.to_string());
                return Some((name, trimmed.to_string()));
            }
        }
    }
    if let Some(pos) = text.find("Command Working Directory:") {
        let rest = &text[pos + "Command Working Directory:".len()..];
        if let Some(line) = rest.lines().next() {
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                let name = Path::new(trimmed)
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| trimmed.to_string());
                return Some((name, trimmed.to_string()));
            }
        }
    }
    None
}

fn line_timestamp_ms(v: &Value) -> Option<u64> {
    if let Some(s) = v["timestamp"].as_str()
        && let Ok(dt) = DateTime::parse_from_rfc3339(s)
    {
        return Some(dt.timestamp_millis().max(0) as u64);
    }
    if let Some(n) = v["timestamp"].as_u64() {
        // Seconds vs milliseconds heuristic.
        return Some(if n < 10_000_000_000 { n * 1000 } else { n });
    }
    None
}

fn local_date_of_ms(ms: u64) -> Option<NaiveDate> {
    Local
        .timestamp_millis_opt(ms as i64)
        .single()
        .map(|d| d.date_naive())
}

fn parse_transcript(
    conv_id: &str,
    path: &Path,
    mtime: u64,
    now: u64,
    today: NaiveDate,
) -> Option<(Session, Option<TokenStats>)> {
    let file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    if len == 0 {
        return None;
    }

    let mtime_is_today = local_date_of_ms(mtime) == Some(today);
    let reader = BufReader::new(file);

    let mut workspace: Option<(String, String)> = None;
    let mut last_prompt = None;
    let mut last_turn_started_at: Option<u64> = None;
    let mut model: Option<String> = None;
    let mut last_line_val: Option<Value> = None;
    let mut tokens = TokenStats::default();

    for raw in reader.lines() {
        let Ok(line) = raw else { break };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if workspace.is_none()
            && (line.contains("Active Workspaces:") || line.contains("Command Working Directory:"))
        {
            workspace = extract_workspace(line);
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        if workspace.is_none()
            && let Some(content) = v["content"].as_str()
            && let Some(found) = extract_workspace(content)
        {
            workspace = Some(found);
        }
        if let Some(m) = v["model"]
            .as_str()
            .or_else(|| v["metadata"]["model"].as_str())
            .or_else(|| v["payload"]["model"].as_str())
            .filter(|s| !s.trim().is_empty())
        {
            model = Some(m.trim().to_string());
        }

        let line_ts = line_timestamp_ms(&v);
        let is_today = line_ts
            .and_then(local_date_of_ms)
            .map_or(mtime_is_today, |d| d == today);

        if v["type"] == "USER_INPUT" {
            if let Some(content) = v["content"].as_str() {
                last_prompt = Some(clean_prompt(content));
            }
            if let Some(ts) = line_ts {
                last_turn_started_at = Some(ts);
            }
            if is_today {
                tokens.messages += 1;
            }
        }
        if is_today {
            if let Some(inp) = v["input_tokens"].as_u64() {
                tokens.input += inp;
            }
            if let Some(out) = v["output_tokens"].as_u64() {
                tokens.output += out;
            }
            if let Some(cache) = v["cache_read_tokens"]
                .as_u64()
                .or_else(|| v["cache_read_input_tokens"].as_u64())
            {
                tokens.cache_read += cache;
            }
            if let Some(cw) = v["cache_write_tokens"]
                .as_u64()
                .or_else(|| v["cache_creation_input_tokens"].as_u64())
            {
                tokens.cache_write += cw;
            }
        }
        last_line_val = Some(v);
    }

    let (project, cwd) = workspace.unwrap_or_else(|| ("Antigravity".to_string(), String::new()));

    let mut status = Status::Idle;
    let mut activity = None;
    let mut summary = None;

    if let Some(last) = last_line_val {
        let source = last["source"].as_str().unwrap_or_default();
        let typ = last["type"].as_str().unwrap_or_default();
        let step_status = last["status"].as_str().unwrap_or_default();

        if source == "USER_EXPLICIT" || (source == "MODEL" && step_status == "RUNNING") {
            status = Status::Working;
            activity = Some(Activity::thinking());
        } else if source == "MODEL" && typ == "PLANNER_RESPONSE" {
            if let Some(tool_calls) = last["tool_calls"].as_array().filter(|a| !a.is_empty()) {
                let call = &tool_calls[0];
                let name = call["name"].as_str().unwrap_or_default();
                let args = &call["args"];
                let act = match name {
                    "run_command" => {
                        let summary = args["toolSummary"]
                            .as_str()
                            .or_else(|| args["CommandLine"].as_str())
                            .unwrap_or("command");
                        Activity::with("run", summary)
                    }
                    "edit_file" => {
                        let p = args["Path"].as_str().unwrap_or("file");
                        Activity::with("edit", file_name(p))
                    }
                    "read_file" => {
                        let p = args["Path"].as_str().unwrap_or("file");
                        Activity::with("read", file_name(p))
                    }
                    "write_file" => {
                        let p = args["Path"].as_str().unwrap_or("file");
                        Activity::with("edit", file_name(p))
                    }
                    "search_web" => {
                        let q = args["query"].as_str().unwrap_or("web");
                        Activity::with("webSearch", q)
                    }
                    _ => Activity::with("tool", name),
                };
                activity = Some(act);
                status = Status::Working;
            } else {
                if now.saturating_sub(mtime) < 20_000 {
                    status = Status::Done;
                } else {
                    status = Status::Idle;
                }
                summary = last["content"].as_str().map(preview);
            }
        }
    }

    let has_today_tokens = tokens.input > 0
        || tokens.output > 0
        || tokens.cache_read > 0
        || tokens.cache_write > 0
        || tokens.messages > 0;

    let session = Session {
        id: conv_id.to_string(),
        project,
        cwd,
        status,
        activity,
        turn_started_at: last_turn_started_at.or(Some(mtime)),
        finished_at: (status == Status::Done || status == Status::Idle).then_some(mtime),
        last_event_at: mtime,
        model: model.or_else(|| Some("Gemini".to_string())),
        context_pct: None,
        summary,
        prompt: last_prompt,
    };

    Some((session, has_today_tokens.then_some(tokens)))
}

fn scan_sessions() -> (Vec<Session>, Option<TokenStats>) {
    let dir = brain_dir();
    let Ok(entries) = fs::read_dir(dir) else {
        return (vec![], None);
    };

    let now = now_ms();
    let today = Local::now().date_naive();
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let transcript = path.join(".system_generated").join("logs").join("transcript.jsonl");
        if let Ok(meta) = fs::metadata(&transcript) {
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            if now.saturating_sub(mtime) < RECENT_SESSION_MS {
                let conv_id = path.file_name().unwrap_or_default().to_string_lossy().to_string();
                files.push((mtime, conv_id, transcript));
            }
        }
    }

    files.sort_by_key(|a| std::cmp::Reverse(a.0));

    let mut sessions = Vec::new();
    let mut total_tokens = TokenStats::default();
    let mut counted_tokens = false;

    for (mtime, conv_id, path) in files.into_iter().take(MAX_SESSIONS) {
        if let Some((session, tokens)) = parse_transcript(&conv_id, &path, mtime, now, today) {
            sessions.push(session);
            if let Some(t) = tokens {
                total_tokens.input += t.input;
                total_tokens.output += t.output;
                total_tokens.cache_read += t.cache_read;
                total_tokens.cache_write += t.cache_write;
                total_tokens.messages += t.messages;
                counted_tokens = true;
            }
        }
    }

    (sessions, counted_tokens.then_some(total_tokens))
}

pub struct AntigravityProvider {
    hub: OnceLock<Arc<Hub>>,
    enabled: AtomicBool,
    /// The last server that answered, tried before discovering again.
    server: Mutex<Option<LocalServer>>,
    cached_limits: Mutex<Option<Vec<Value>>>,
    last_statuses: Mutex<HashMap<String, Status>>,
}

impl Default for AntigravityProvider {
    fn default() -> Self {
        Self {
            hub: OnceLock::new(),
            enabled: AtomicBool::new(true),
            server: Mutex::default(),
            cached_limits: Mutex::default(),
            last_statuses: Mutex::default(),
        }
    }
}

fn completion_alert_enabled(hub: &Hub) -> bool {
    hub.app()
        .try_state::<Settings>()
        .and_then(|s| s.get("agents.completionAlert"))
        .and_then(|v| v.as_bool())
        .unwrap_or(true)
}

impl AntigravityProvider {
    /// Publishes the current state; `true` when the quota could be read.
    fn refresh(&self, hub: &Hub, check_quota: bool, initial: bool) -> bool {
        let exe = executable(hub);
        if !self.enabled.load(Ordering::Relaxed) {
            return false;
        }
        let connected = if check_quota {
            let cached = self.server.lock().unwrap().clone();
            let mut pids = None;
            let found = cached
                .and_then(|s| quota(&s).map(|limits| (s, limits)))
                .or_else(|| {
                    discover(pids.insert(language_servers(&exe)))
                        .into_iter()
                        .find_map(|s| quota(&s).map(|limits| (s, limits)))
                });
            let ok = found.is_some();
            if let Some((server, limits)) = found {
                *self.server.lock().unwrap() = Some(server);
                *self.cached_limits.lock().unwrap() = Some(limits);
            }
            ok
        } else {
            self.cached_limits.lock().unwrap().is_some()
        };

        let limits = self.cached_limits.lock().unwrap().clone().unwrap_or_default();
        let (sessions, tokens_today) = scan_sessions();

        {
            let mut prev = self.last_statuses.lock().unwrap();
            for s in &sessions {
                let was = prev.insert(s.id.clone(), s.status);
                if !initial
                    && s.status == Status::Done
                    && was != Some(Status::Done)
                    && completion_alert_enabled(hub)
                    && let Some(activities) = activities::handle()
                {
                    let mut alert =
                        PopActivity::alert(format!("antigravity.done.{}", s.id), "antigravity", Duration::from_secs(5));
                    alert.caption = Some("Antigravity".into());
                    alert.title = if s.project.is_empty() {
                        i18n::t(hub.app(), "agents.status.done")
                    } else {
                        format!("{} · {}", s.project, i18n::t(hub.app(), "agents.status.done"))
                    };
                    alert.subtitle = s.summary.clone();
                    alert.icon = Some("sparkles".into());
                    alert.color = Some(GREEN.into());
                    alert.priority = 70;
                    activities.upsert(alert);
                }
            }
        }

        let running = connected || !sessions.is_empty();

        hub.publish(
            self.id(),
            json!({
                "available": running || exe.is_file(),
                "exe": exe,
                "defaultExe": default_executable(),
                "connected": connected,
                "limits": limits,
                "sessions": sessions,
                "tokensToday": tokens_today,
                "error": (!connected).then_some(if running { "service-unavailable" } else { "not-running" }),
            }),
        );
        connected
    }
}

impl Provider for AntigravityProvider {
    fn id(&self) -> &'static str {
        "antigravity"
    }

    fn set_enabled(&self, enabled: bool) {
        let prev = self.enabled.swap(enabled, Ordering::Relaxed);
        if let Some(hub) = self.hub.get() {
            if !enabled {
                hub.publish(
                    self.id(),
                    json!({
                        "available": false,
                        "exe": executable(hub),
                        "defaultExe": default_executable(),
                        "connected": false,
                        "limits": [],
                        "sessions": [],
                        "tokensToday": Value::Null,
                        "error": Value::Null,
                    }),
                );
            } else if !prev {
                let hub = hub.clone();
                self.refresh(&hub, true, true);
            }
        }
    }

    fn start(self: Arc<Self>, hub: Arc<Hub>) {
        let _ = self.hub.set(hub.clone());
        std::thread::spawn(move || {
            let mut last_quota = Instant::now() - CONNECTED_POLL;
            let mut connected = false;
            let mut initial = true;
            loop {
                if self.enabled.load(Ordering::Relaxed) {
                    let now = Instant::now();
                    let need_quota = now.duration_since(last_quota) >= if connected {
                        CONNECTED_POLL
                    } else {
                        DISCONNECTED_POLL
                    };
                    if need_quota {
                        connected = self.refresh(&hub, true, initial);
                        last_quota = now;
                    } else {
                        self.refresh(&hub, false, initial);
                    }
                    initial = false;
                }
                std::thread::sleep(Duration::from_secs(3));
            }
        });
    }

    fn action(&self, action: &str, payload: Value) -> Result<Value, String> {
        let hub = self.hub.get().ok_or("antigravity: not started")?;
        match action {
            "pickExe" => {
                Ok(crate::dialog::pick_file("Antigravity", "*.exe")
                    .map_or(Value::Null, Value::String))
            }
            "setExe" => {
                let exe = payload.as_str().map(str::trim).filter(|s| !s.is_empty());
                crate::settings::set(
                    hub.app(),
                    EXE_KEY,
                    exe.map_or(Value::Null, |s| Value::String(s.into())),
                );
                *self.server.lock().unwrap() = None;
                *self.cached_limits.lock().unwrap() = None;
                self.refresh(hub, true, true);
                Ok(Value::Null)
            }
            "launch" => {
                let exe = executable(hub);
                if !exe.is_file() {
                    return Err(format!("Antigravity not found at {}", exe.display()));
                }
                std::process::Command::new(exe)
                    .spawn()
                    .map_err(|e| format!("couldn't start Antigravity: {e}"))?;
                Ok(Value::Null)
            }
            "openProject" => {
                let cwd = payload.as_str().unwrap_or_default();
                if !cwd.is_empty() {
                    crate::settings::open_url(&vscode_url(cwd));
                }
                Ok(Value::Null)
            }
            _ => Err(format!("antigravity: unsupported action '{action}'")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_remaining_fractions_and_reset_dates() {
        let data = json!({"response":{"groups":[{"displayName":"Gemini Models","buckets":[{"window":"5h","remainingFraction":0.75,"resetTime":"2026-11-03T08:22:05Z"},{"window":"weekly","remainingFraction":0.4}]}]}});
        let limits = parse_limits(&data);
        assert_eq!(limits.len(), 2);
        assert_eq!(limits[0]["usedPct"], 25.0);
        assert_eq!(limits[0]["label"], "Gemini Models");
        assert!(limits[0]["resetsAt"].as_i64().unwrap() > 0);
        assert_eq!(limits[1]["resetsAt"], Value::Null);
    }

    #[test]
    fn skips_out_of_range_and_missing_fractions() {
        let data = json!({"response":{"groups":[{"buckets":[{"remainingFraction":2.0},{"window":"5h"}]}]}});
        assert!(parse_limits(&data).is_empty());
        assert!(parse_limits(&json!({})).is_empty());
    }

    #[test]
    fn transcript_filters_today_tokens_and_extracts_model_and_search() {
        let dir = std::env::temp_dir().join(format!("antigravity-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("transcript.jsonl");
        let today = Local::now().date_naive();
        let yesterday = today.pred_opt().unwrap_or(today);
        let ts_yesterday = format!("{yesterday}T12:00:00Z");
        let ts_today = format!("{today}T12:00:00Z");
        let lines = [
            json!({
                "type": "USER_INPUT",
                "source": "USER_EXPLICIT",
                "timestamp": ts_yesterday,
                "content": "yesterday prompt",
                "input_tokens": 500,
                "output_tokens": 200
            })
            .to_string(),
            json!({
                "type": "USER_INPUT",
                "source": "USER_EXPLICIT",
                "timestamp": ts_today,
                "model": "claude-sonnet-4",
                "content": "today prompt",
                "input_tokens": 100
            })
            .to_string(),
            json!({
                "type": "PLANNER_RESPONSE",
                "source": "MODEL",
                "timestamp": ts_today,
                "model": "claude-sonnet-4",
                "input_tokens": 50,
                "output_tokens": 40,
                "cache_read_tokens": 20,
                "cache_write_tokens": 10,
                "tool_calls": [{ "name": "search_web", "args": { "query": "rust win32" } }]
            })
            .to_string(),
        ];
        fs::write(&path, lines.join("\n") + "\n").unwrap();
        let now = now_ms();
        let (session, tokens) = parse_transcript("c1", &path, now, now, today).unwrap();
        let tokens = tokens.unwrap();
        assert_eq!(tokens.input, 150);
        assert_eq!(tokens.output, 40);
        assert_eq!(tokens.cache_read, 20);
        assert_eq!(tokens.cache_write, 10);
        assert_eq!(tokens.messages, 1);
        assert_eq!(session.model.as_deref(), Some("claude-sonnet-4"));
        let act = session.activity.unwrap();
        assert_eq!(act.kind, "webSearch");
        assert_eq!(act.arg.as_deref(), Some("rust win32"));
        assert_eq!(session.turn_started_at, line_timestamp_ms(&json!({ "timestamp": ts_today })));
        let _ = fs::remove_dir_all(&dir);
    }
}
