//! "Ask Claude" from the island: runs the Claude Code CLI headless
//! (`claude -p`, stream-json in and out) with the user's own login, streams
//! the answer in, and keeps one conversation going with `--resume`.
//!
//! Questions can carry attachments: a screenshot of the window you were using
//! (`capture.rs`) or files dropped on the island. Images go as images; other
//! files by path, for Claude's Read tool.

mod capture;

use std::io::{BufRead, BufReader, Read, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::Manager;

use super::Provider;
use super::activities::{self, Activity};
use crate::hub::Hub;
use crate::i18n;

pub const ID: &str = "ask";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Streaming produces dozens of deltas per second: publish at most ~16 times a second.
const PUBLISH_EVERY: Duration = Duration::from_millis(60);
/// Larger images go by path instead (the API takes up to 5 MB per image).
const MAX_IMAGE_BYTES: u64 = 3_500_000;
/// Thumbnails for the attachment chips.
const MAX_THUMB_BYTES: u64 = 6_000_000;
const CLAUDE_ORANGE: &str = "#D97757";

const SYSTEM_PROMPT: &str = "You are answering through Island for Windows, a small pill at the top of the user's Windows \
screen. Answer in {language}, short and direct: a few sentences or a short list. Avoid tables, headings and long \
code blocks unless the user asks. Use at most **bold** and `code` as formatting. In this window you can't ask for \
permission: if a task needs editing files or running commands, explain what you would do and suggest opening \
Claude Code to run it. When an image is attached, it is the user's screen or a file they want you to see.";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub path: String,
    pub name: String,
    pub is_image: bool,
    /// "Screen: Chrome"… (the file name when `None`).
    pub label: Option<String>,
    #[serde(default)]
    pub thumb: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Message {
    from_user: bool,
    text: String,
    error: bool,
    attachments: Vec<Attachment>,
}

/// What Claude is doing right now (worded by the frontend).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    kind: &'static str,
    arg: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
struct State {
    /// The Claude Code CLI or Ollama was found.
    available: bool,
    backend: Option<String>,
    messages: Vec<Message>,
    running: bool,
    status: Option<Status>,
    /// A finished answer the user hasn't looked at yet.
    unread: bool,
}

struct Ctx {
    hub: Arc<Hub>,
    state: Mutex<State>,
    session_id: Mutex<Option<String>>,
    child: Mutex<Option<Child>>,
    /// The ask page is on screen: no "Claude answered" alert needed.
    viewing: Mutex<bool>,
    ollama_cancel: std::sync::atomic::AtomicBool,
    generation: std::sync::atomic::AtomicU64,
}

impl Ctx {
    fn publish(&self) {
        let state = self.state.lock().unwrap().clone();
        self.hub.publish(ID, &state);
    }

    fn update(&self, f: impl FnOnce(&mut State)) {
        f(&mut self.state.lock().unwrap());
        self.publish();
    }
}

#[derive(Default)]
pub struct AskProvider {
    ctx: Mutex<Option<Arc<Ctx>>>,
}

#[derive(Deserialize)]
struct SendRequest {
    text: String,
    #[serde(default)]
    attachments: Vec<Attachment>,
}

impl Provider for AskProvider {
    fn id(&self) -> &'static str {
        ID
    }

    fn start(self: Arc<Self>, hub: Arc<Hub>) {
        let has_claude = find_claude().is_some();
        let ollama_model = if !has_claude { check_ollama() } else { None };
        let available = has_claude || ollama_model.is_some();
        let backend = if has_claude {
            Some("claude".to_string())
        } else if ollama_model.is_some() {
            Some("ollama".to_string())
        } else {
            None
        };

        let ctx = Arc::new(Ctx {
            hub,
            state: Mutex::new(State {
                available,
                backend,
                ..Default::default()
            }),
            session_id: Mutex::default(),
            child: Mutex::default(),
            viewing: Mutex::default(),
            ollama_cancel: std::sync::atomic::AtomicBool::new(false),
            generation: std::sync::atomic::AtomicU64::new(0),
        });
        *self.ctx.lock().unwrap() = Some(ctx.clone());
        ctx.publish();
    }

    fn action(&self, action: &str, payload: Value) -> Result<Value, String> {
        let ctx = self.ctx.lock().unwrap().clone().ok_or("ask not started")?;
        match action {
            "send" => {
                let request: SendRequest =
                    serde_json::from_value(payload).map_err(|e| e.to_string())?;
                send(&ctx, request.text, request.attachments);
            }
            "cancel" => cancel(&ctx),
            "probe" => {
                let has_claude = find_claude().is_some();
                let ollama_model = if !has_claude { check_ollama() } else { None };
                let available = has_claude || ollama_model.is_some();
                let backend = if has_claude {
                    Some("claude".to_string())
                } else if ollama_model.is_some() {
                    Some("ollama".to_string())
                } else {
                    None
                };
                ctx.update(|s| {
                    s.available = available;
                    s.backend = backend;
                });
            }
            "new" => {
                ctx.generation
                    .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                cancel(&ctx);
                *ctx.session_id.lock().unwrap_or_else(|e| e.into_inner()) = None;
                ctx.update(|s| {
                    s.messages.clear();
                    s.unread = false;
                    s.status = None;
                    s.running = false;
                });
            }
            "viewing" => {
                let viewing = payload.as_bool().unwrap_or(false);
                *ctx.viewing.lock().unwrap() = viewing;
                if viewing {
                    ctx.update(|s| s.unread = false);
                    if let Some(a) = activities::handle() {
                        a.remove("ask.answer");
                    }
                }
            }
            // Screenshot of the window used before coming to the island.
            "screenshot" => {
                let folder = ctx
                    .hub
                    .app()
                    .path()
                    .app_data_dir()
                    .map_err(|e| e.to_string())?
                    .join("attachments");
                let shot = capture::capture(crate::window::last_foreground(), &folder)
                    .ok_or("capture failed")?;
                let app = ctx.hub.app();
                let label = match shot.title {
                    Some(title) => i18n::t(app, "ask.screenOf").replace("{title}", &title),
                    None => i18n::t(app, "ask.wholeScreen"),
                };
                let mut attachment = attachment_for(&shot.path);
                attachment.label = Some(label);
                return serde_json::to_value(attachment).map_err(|e| e.to_string());
            }
            // Files dropped on the island → attachments (with thumbnails).
            "attachments" => {
                let paths: Vec<String> =
                    serde_json::from_value(payload).map_err(|e| e.to_string())?;
                let list: Vec<Attachment> =
                    paths.iter().map(|p| attachment_for(Path::new(p))).collect();
                return serde_json::to_value(list).map_err(|e| e.to_string());
            }
            _ => return Err(format!("{ID}: unknown action '{action}'")),
        }
        Ok(Value::Null)
    }
}

pub fn attachment_for(path: &Path) -> Attachment {
    let media = image_media_type(path);
    let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(u64::MAX);
    Attachment {
        path: path.to_string_lossy().to_string(),
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default(),
        is_image: media.is_some() && size <= MAX_IMAGE_BYTES,
        label: None,
        thumb: media
            .filter(|_| size <= MAX_THUMB_BYTES)
            .and_then(|m| data_url(path, m)),
    }
}

pub fn image_media_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_string_lossy().to_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return None,
    })
}

pub fn data_url(path: &Path, media: &str) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    Some(format!(
        "data:{media};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ))
}

fn send(ctx: &Arc<Ctx>, text: String, attachments: Vec<Attachment>) {
    let app = ctx.hub.app().clone();
    let mut prompt = text.trim().to_string();
    if prompt.is_empty() && attachments.is_empty() {
        return;
    }
    {
        let mut s = ctx.state.lock().unwrap_or_else(|e| e.into_inner());
        if s.running {
            return;
        }
        s.running = true;
    }
    ctx.ollama_cancel
        .store(false, std::sync::atomic::Ordering::SeqCst);
    if prompt.is_empty() {
        let key = if attachments.iter().any(|a| a.is_image) {
            "ask.defaultImage"
        } else {
            "ask.defaultFile"
        };
        prompt = i18n::t(&app, key);
    }

    ctx.update(|s| {
        s.messages.push(Message {
            from_user: true,
            text: prompt.clone(),
            error: false,
            attachments: attachments.clone(),
        });
        s.messages.push(Message {
            from_user: false,
            text: String::new(),
            error: false,
            attachments: vec![],
        });
        s.unread = false;
    });

    let chat_gen = ctx
        .generation
        .load(std::sync::atomic::Ordering::SeqCst);
    let claude = find_claude();
    let ollama_model = if claude.is_none() { check_ollama() } else { None };

    if claude.is_none() && ollama_model.is_none() {
        ctx.update(|s| {
            s.available = false;
            s.backend = None;
        });
        fail(ctx, i18n::t(&app, "ask.notFound"));
        return;
    }

    if let Some(model) = ollama_model {
        let history = {
            let mut s = ctx.state.lock().unwrap_or_else(|e| e.into_inner());
            s.available = true;
            s.backend = Some("ollama".to_string());
            // Exclude the empty trailing assistant placeholder.
            let len = s.messages.len().saturating_sub(1);
            s.messages[..len].to_vec()
        };
        ctx.publish();
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            if let Err(e) = send_ollama(&ctx, chat_gen, &model, &history)
                && ctx.generation.load(std::sync::atomic::Ordering::SeqCst) == chat_gen
            {
                fail(&ctx, e);
            }
        });
        return;
    }

    let Some(claude) = claude else {
        fail(ctx, i18n::t(&app, "ask.notFound"));
        return;
    };
    ctx.update(|s| {
        s.available = true;
        s.backend = Some("claude".to_string());
    });
    let input = match build_input(&prompt, &attachments) {
        Ok(input) => input,
        Err(e) => {
            fail(
                ctx,
                i18n::t(&app, "ask.attachmentFailed").replace("{error}", &e),
            );
            return;
        }
    };

    let home = std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let language = i18n::t(&app, "language.name");
    let mut command = Command::new(&claude);
    command
        .current_dir(home)
        .args([
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
        ])
        .arg("--include-partial-messages")
        // The island's own questions shouldn't show up as sessions in the island.
        .args(["--settings", r#"{"disableAllHooks":true}"#])
        .args([
            "--append-system-prompt",
            &SYSTEM_PROMPT.replace("{language}", &language),
        ])
        // Read-only tools work without asking; the web needs an explicit allowance headless.
        .args(["--allowedTools", "WebSearch", "WebFetch"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW);
    if let Some(id) = ctx.session_id.lock().unwrap().clone() {
        command.args(["--resume", &id]);
    }

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(e) => {
            if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) == chat_gen {
                fail(
                    ctx,
                    i18n::t(&app, "ask.startFailed").replace("{error}", &e.to_string()),
                );
            }
            return;
        }
    };
    let mut child_slot = ctx.child.lock().unwrap_or_else(|e| e.into_inner());
    if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen {
        let _ = child.kill();
        let _ = child.wait();
        return;
    }
    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    *child_slot = Some(child);
    drop(child_slot);
    ctx.update(|s| {
        if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen {
            return;
        }
        s.running = true;
        s.status = Some(Status {
            kind: "thinking",
            arg: None,
        });
    });

    let ctx = ctx.clone();
    std::thread::spawn(move || {
        if let Some(mut stdin) = stdin {
            let _ = stdin.write_all(input.as_bytes());
        }
        let errors = Arc::new(Mutex::new(String::new()));
        if let Some(mut stderr) = stderr {
            let errors = errors.clone();
            std::thread::spawn(move || {
                let mut text = String::new();
                let _ = stderr.read_to_string(&mut text);
                *errors.lock().unwrap() = text;
            });
        }
        let outcome = stdout
            .map(|out| stream(&ctx, chat_gen, out))
            .unwrap_or_default();
        let status = if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) == chat_gen {
            ctx.child
                .lock()
                .unwrap()
                .take()
                .and_then(|mut c| c.wait().ok())
        } else {
            None
        };
        // Give stderr a moment to be collected.
        std::thread::sleep(Duration::from_millis(50));
        finish(
            &ctx,
            chat_gen,
            outcome,
            status.is_some_and(|s| s.success()),
            &errors.lock().unwrap(),
        );
    });
}

#[derive(Default)]
struct Outcome {
    result: Option<String>,
    is_error: bool,
    denied: Vec<String>,
}

/// Reads the stream-json events into the last (assistant) message.
fn stream(ctx: &Ctx, chat_gen: u64, stdout: impl Read) -> Outcome {
    let mut outcome = Outcome::default();
    let mut text_in_block = false;
    let mut last_publish = Instant::now();
    for line in BufReader::new(stdout).lines() {
        if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen {
            break;
        }
        let Ok(line) = line else { break };
        if !line.starts_with('{') {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen {
            break;
        }
        if let Some(id) = v["session_id"].as_str().filter(|s| !s.is_empty()) {
            *ctx.session_id.lock().unwrap() = Some(id.to_string());
        }
        let mut state = ctx.state.lock().unwrap();
        if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen {
            break;
        }
        match v["type"].as_str() {
            Some("stream_event") => {
                let ev = &v["event"];
                match ev["type"].as_str() {
                    Some("content_block_start") => match ev["content_block"]["type"].as_str() {
                        Some("tool_use") => {
                            let tool = ev["content_block"]["name"]
                                .as_str()
                                .unwrap_or("")
                                .to_string();
                            state.status = Some(Status {
                                kind: "tool",
                                arg: Some(tool),
                            });
                            text_in_block = false;
                        }
                        Some("text") => {
                            // Text after a tool call starts a new paragraph.
                            if let Some(reply) = state.messages.last_mut()
                                && !reply.text.is_empty()
                                && !text_in_block
                            {
                                reply.text.push_str("\n\n");
                            }
                            text_in_block = true;
                            state.status = Some(Status {
                                kind: "writing",
                                arg: None,
                            });
                        }
                        _ => {}
                    },
                    Some("content_block_delta") if ev["delta"]["type"] == "text_delta" => {
                        if let Some(reply) = state.messages.last_mut() {
                            reply
                                .text
                                .push_str(ev["delta"]["text"].as_str().unwrap_or(""));
                        }
                    }
                    _ => {}
                }
            }
            Some("result") => {
                outcome.is_error = v["is_error"].as_bool().unwrap_or(false);
                outcome.result = v["result"].as_str().map(str::to_string);
                for d in v["permission_denials"].as_array().into_iter().flatten() {
                    if let Some(name) = d["tool_name"].as_str()
                        && !outcome.denied.iter().any(|n| n == name)
                    {
                        outcome.denied.push(name.to_string());
                    }
                }
            }
            _ => {}
        }
        drop(state);
        if last_publish.elapsed() >= PUBLISH_EVERY {
            last_publish = Instant::now();
            ctx.publish();
        }
    }
    outcome
}

fn finish(ctx: &Ctx, chat_gen: u64, outcome: Outcome, success: bool, errors: &str) {
    if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen {
        return;
    }
    let app = ctx.hub.app().clone();
    let mut answer: Option<String> = None;
    ctx.update(|s| {
        if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen {
            return;
        }
        s.running = false;
        s.status = None;
        let Some(reply) = s.messages.last_mut() else {
            return;
        };
        let cancelled = !success && outcome.result.is_none() && errors.trim().is_empty();
        if reply.text.is_empty()
            && let Some(result) = outcome.result.as_deref().filter(|r| !r.trim().is_empty())
        {
            reply.text = result.trim().to_string();
        }
        if outcome.is_error || (reply.text.is_empty() && !cancelled) {
            let detail = outcome
                .result
                .as_deref()
                .map(str::trim)
                .filter(|r| !r.is_empty())
                .or(Some(errors.trim()).filter(|e| !e.is_empty()))
                .map(str::to_string)
                .unwrap_or_else(|| i18n::t(&app, "ask.noAnswer"));
            log::warn!("ask: {detail}");
            reply.error = true;
            reply.text = if reply.text.is_empty() {
                detail
            } else {
                format!("{}\n\n{detail}", reply.text)
            };
        } else if cancelled && reply.text.is_empty() {
            reply.text = i18n::t(&app, "ask.interrupted");
            reply.error = true;
        }
        if !outcome.denied.is_empty() {
            let note = i18n::t(&app, "ask.denied").replace("{tools}", &outcome.denied.join(", "));
            reply.text.push_str(&format!("\n\n{note}"));
        }
        s.unread = true;
        if !reply.error {
            answer = Some(reply.text.clone());
        }
    });

    // Answered while you were elsewhere: say so (click to read).
    if let Some(text) = answer
        && !*ctx.viewing.lock().unwrap()
        && let Some(activities) = activities::handle()
    {
        let flat = text
            .replace("**", "")
            .replace('`', "")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let mut preview: String = flat.chars().take(140).collect();
        if flat.chars().count() > 140 {
            preview.push('…');
        }
        let mut alert = Activity::alert("ask.answer", "ask", Duration::from_secs(8));
        alert.caption = Some("Claude".into());
        alert.title = i18n::t(&app, "ask.answered");
        alert.subtitle = Some(preview);
        alert.icon = Some("claude".into());
        alert.color = Some(CLAUDE_ORANGE.into());
        alert.priority = 70;
        alert.expand = true;
        activities.upsert(alert);
    }
}

fn fail(ctx: &Ctx, message: String) {
    ctx.update(|s| {
        if let Some(reply) = s.messages.last_mut() {
            reply.text = message;
            reply.error = true;
        }
        s.running = false;
        s.status = None;
    });
}

fn cancel(ctx: &Ctx) {
    ctx.ollama_cancel
        .store(true, std::sync::atomic::Ordering::SeqCst);
    let killed = if let Some(child) = ctx.child.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        let _ = child.kill();
        true
    } else {
        false
    };
    if !killed {
        ctx.update(|s| {
            s.running = false;
            s.status = None;
        });
    }
}

/// One stream-json user message: the images, then the text (other files by path).
fn build_input(prompt: &str, attachments: &[Attachment]) -> Result<String, String> {
    let mut content = Vec::new();
    for a in attachments.iter().filter(|a| a.is_image) {
        let path = Path::new(&a.path);
        let media = image_media_type(path).ok_or_else(|| format!("{}: not an image", a.name))?;
        let meta = std::fs::metadata(path).map_err(|e| format!("{}: {e}", a.name))?;
        if meta.len() > MAX_IMAGE_BYTES {
            return Err(format!("{}: image is too large", a.name));
        }
        let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", a.name))?;
        let data = base64::engine::general_purpose::STANDARD.encode(bytes);
        content.push(json!({ "type": "image", "source": { "type": "base64", "media_type": media, "data": data } }));
    }
    let mut text = prompt.to_string();
    let files: Vec<&Attachment> = attachments.iter().filter(|a| !a.is_image).collect();
    if !files.is_empty() {
        text.push_str("\n\nAttached files (read them with the Read tool if needed):");
        for f in files {
            text.push_str(&format!("\n- {}", f.path));
        }
    }
    content.push(json!({ "type": "text", "text": text }));
    Ok(
        json!({ "type": "user", "message": { "role": "user", "content": content } }).to_string()
            + "\n",
    )
}

/// The Claude Code CLI: on PATH, the standalone install (`~/.local/bin`), or
/// the binary bundled with the newest VS Code extension.
pub fn find_claude() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            for ext in ["exe", "cmd", "bat"] {
                let candidate = dir.join(format!("claude.{ext}"));
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }
    let home = PathBuf::from(std::env::var_os("USERPROFILE")?);
    let local = home.join(".local").join("bin").join("claude.exe");
    if local.is_file() {
        return Some(local);
    }
    std::fs::read_dir(home.join(".vscode").join("extensions"))
        .ok()?
        .flatten()
        .filter(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("anthropic.claude-code-")
        })
        .map(|e| {
            e.path()
                .join("resources")
                .join("native-binary")
                .join("claude.exe")
        })
        .filter(|p| p.is_file())
        .max_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok())
}

/// Checks if an Ollama instance is available locally and returns the first model name.
pub fn check_ollama() -> Option<String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_millis(600)))
        .build()
        .into();
    let mut response = agent
        .get("http://127.0.0.1:11434/api/tags")
        .call()
        .ok()?;
    let body = response
        .body_mut()
        .with_config()
        .limit(64 * 1024)
        .read_to_string()
        .ok()?;
    let val: Value = serde_json::from_str(&body).ok()?;
    let models = val["models"].as_array()?;
    let first = models.first()?;
    first["name"].as_str().map(|s| s.to_string())
}

const MAX_OLLAMA_TEXT_BYTES: usize = 64 * 1024;

fn read_text_attachment(path: &Path) -> Option<String> {
    let file = std::fs::File::open(path).ok()?;
    let mut buf = Vec::new();
    file.take(MAX_OLLAMA_TEXT_BYTES as u64 + 1)
        .read_to_end(&mut buf)
        .ok()?;
    let truncated = buf.len() > MAX_OLLAMA_TEXT_BYTES;
    if truncated {
        let end = match std::str::from_utf8(&buf[..MAX_OLLAMA_TEXT_BYTES]) {
            Ok(_) => MAX_OLLAMA_TEXT_BYTES,
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => return None,
        };
        buf.truncate(end);
    }
    // Reject binary files containing NUL bytes.
    if buf.contains(&0) {
        return None;
    }
    let mut text = String::from_utf8(buf).ok()?;
    if truncated {
        text.push_str("\n…[truncated]");
    }
    Some(text)
}

fn build_ollama_messages(history: &[Message], system: &str) -> Vec<Value> {
    let mut messages = vec![json!({
        "role": "system",
        "content": system,
    })];
    for m in history {
        if m.error {
            continue;
        }
        if m.from_user {
            let mut images = Vec::new();
            let mut content = m.text.clone();
            for a in &m.attachments {
                let path = Path::new(&a.path);
                if a.is_image {
                    if let Ok(bytes) = std::fs::read(path) {
                        images.push(base64::engine::general_purpose::STANDARD.encode(bytes));
                    }
                } else if let Some(text) = read_text_attachment(path) {
                    content.push_str(&format!("\n\n<file name=\"{}\">\n{text}\n</file>", a.name));
                } else {
                    content.push_str(&format!("\n\n[Attached file: {}]", a.path));
                }
            }
            let mut entry = json!({
                "role": "user",
                "content": content,
            });
            if !images.is_empty() {
                entry["images"] = json!(images);
            }
            messages.push(entry);
        } else if !m.text.trim().is_empty() {
            messages.push(json!({
                "role": "assistant",
                "content": m.text,
            }));
        }
    }
    messages
}

fn send_ollama(
    ctx: &Arc<Ctx>,
    chat_gen: u64,
    model: &str,
    history: &[Message],
) -> Result<(), String> {
    let app = ctx.hub.app().clone();
    let language = i18n::t(&app, "language.name");
    let system = SYSTEM_PROMPT.replace("{language}", &language);
    let messages = build_ollama_messages(history, &system);

    let payload = json!({
        "model": model,
        "messages": messages,
        "stream": true,
    });

    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_recv_response(Some(Duration::from_secs(60)))
        .timeout_recv_body(Some(Duration::from_secs(30)))
        .build()
        .into();

    let mut response = agent
        .post("http://127.0.0.1:11434/api/chat")
        .header("Content-Type", "application/json")
        .send(payload.to_string().as_bytes())
        .map_err(|e| format!("Ollama request failed: {e}"))?;

    ctx.update(|s| {
        if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen {
            return;
        }
        s.running = true;
        s.status = Some(Status {
            kind: "thinking",
            arg: None,
        });
    });

    let reader = BufReader::new(response.body_mut().as_reader());
    let mut last_published = Instant::now();
    let mut full_text = String::new();

    for line in reader.lines() {
        if ctx.ollama_cancel.load(std::sync::atomic::Ordering::SeqCst)
            || ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen
        {
            break;
        }
        let Ok(line) = line else { break };
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<Value>(line) {
            if let Some(chunk) = val["message"]["content"]
                .as_str()
                .or_else(|| val["response"].as_str())
            {
                full_text.push_str(chunk);
                if last_published.elapsed() >= PUBLISH_EVERY {
                    let text = full_text.clone();
                    ctx.update(|s| {
                        if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen {
                            return;
                        }
                        if let Some(reply) = s.messages.last_mut() {
                            reply.text = text;
                        }
                        s.status = Some(Status {
                            kind: "writing",
                            arg: None,
                        });
                    });
                    last_published = Instant::now();
                }
            }
            if val["done"].as_bool() == Some(true) {
                break;
            }
        }
    }

    if ctx.generation.load(std::sync::atomic::Ordering::SeqCst) != chat_gen {
        return Ok(());
    }

    if ctx.ollama_cancel.load(std::sync::atomic::Ordering::SeqCst) {
        ctx.update(|s| {
            if let Some(reply) = s.messages.last_mut() {
                if full_text.trim().is_empty() {
                    reply.text = i18n::t(&app, "ask.interrupted");
                    reply.error = true;
                } else {
                    reply.text = full_text.clone();
                }
            }
            s.running = false;
            s.status = None;
            s.unread = false;
        });
        return Ok(());
    }

    ctx.update(|s| {
        if let Some(reply) = s.messages.last_mut() {
            reply.text = full_text.clone();
        }
        s.running = false;
        s.status = None;
        s.unread = !*ctx.viewing.lock().unwrap_or_else(|e| e.into_inner());
    });

    if !*ctx.viewing.lock().unwrap() && let Some(activities) = activities::handle() {
        let flat = full_text
            .replace("**", "")
            .replace('`', "")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ");
        let mut preview: String = flat.chars().take(140).collect();
        if flat.chars().count() > 140 {
            preview.push('…');
        }
        let mut alert = Activity::alert("ask.answer", "ask", Duration::from_secs(8));
        alert.caption = Some("Ollama".into());
        alert.title = i18n::t(&app, "ask.ollamaAnswered");
        alert.subtitle = Some(preview);
        alert.icon = Some("code".into());
        alert.color = Some(crate::providers::activities::BLUE.into());
        alert.priority = 70;
        alert.expand = true;
        activities.upsert(alert);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ollama_messages_preserve_multi_turn_and_text_attachments() {
        let dir = std::env::temp_dir().join(format!("ask-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let txt_path = dir.join("note.txt");
        std::fs::write(&txt_path, "hello world").unwrap();

        let history = vec![
            Message {
                from_user: true,
                text: "First question".into(),
                error: false,
                attachments: vec![],
            },
            Message {
                from_user: false,
                text: "First answer".into(),
                error: false,
                attachments: vec![],
            },
            Message {
                from_user: true,
                text: "Follow up".into(),
                error: false,
                attachments: vec![Attachment {
                    path: txt_path.to_string_lossy().into_owned(),
                    name: "note.txt".into(),
                    is_image: false,
                    label: None,
                    thumb: None,
                }],
            },
        ];
        let msgs = build_ollama_messages(&history, "Be concise.");
        assert_eq!(msgs.len(), 4);
        assert_eq!(msgs[0]["role"], "system");
        assert_eq!(msgs[1]["role"], "user");
        assert_eq!(msgs[2]["role"], "assistant");
        assert_eq!(msgs[2]["content"], "First answer");
        assert_eq!(msgs[3]["role"], "user");
        let content = msgs[3]["content"].as_str().unwrap();
        assert!(content.contains("Follow up"));
        assert!(content.contains("hello world"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_text_attachment_truncates_on_utf8_boundary() {
        let dir = std::env::temp_dir().join(format!("ask-utf8-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("boundary.txt");

        let mut bytes = vec![b'a'; MAX_OLLAMA_TEXT_BYTES - 1];
        bytes.extend_from_slice("é".as_bytes());
        std::fs::write(&path, &bytes).unwrap();

        let text = read_text_attachment(&path).expect("should truncate cleanly at UTF-8 boundary");
        let expected = format!("{}\n…[truncated]", "a".repeat(MAX_OLLAMA_TEXT_BYTES - 1));
        assert_eq!(text, expected);

        let bad_path = dir.join("invalid.bin");
        let mut bad_bytes = vec![0xFF; 8];
        bad_bytes.extend_from_slice(&vec![b'a'; MAX_OLLAMA_TEXT_BYTES]);
        std::fs::write(&bad_path, &bad_bytes).unwrap();
        assert_eq!(read_text_attachment(&bad_path), None);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
