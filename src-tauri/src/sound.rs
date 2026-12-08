//! Short alert sounds: Windows' own (the calendar chime), audio files (the
//! Claude Code alerts, MP3 / WAV / WMA through MCI), and synthesized PCM cues
//! gated by `island.sound.*` settings.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::settings::Settings;

/// Sound feedback categories controlled by `island.sound.*` settings.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Category {
    Alerts,
    TimerChimes,
    #[cfg(test)]
    VolumeClicks,
}

impl Category {
    const fn setting_key(self) -> &'static str {
        match self {
            Category::Alerts => "island.sound.alerts",
            Category::TimerChimes => "island.sound.timerChimes",
            #[cfg(test)]
            Category::VolumeClicks => "island.sound.volumeClicks",
        }
    }

    const fn default_enabled(self) -> bool {
        match self {
            Category::Alerts => true,
            Category::TimerChimes => true,
            #[cfg(test)]
            Category::VolumeClicks => false,
        }
    }
}

fn read_bool_or(value: Option<Value>, default: bool) -> bool {
    value.and_then(|v| v.as_bool()).unwrap_or(default)
}

fn parse_volume_percent(value: Option<Value>) -> u32 {
    let raw = match value {
        Some(Value::Number(n)) => {
            if let Some(u) = n.as_u64() {
                u as f64
            } else if let Some(i) = n.as_i64() {
                i as f64
            } else {
                n.as_f64().unwrap_or(75.0)
            }
        }
        _ => 75.0,
    };
    if !raw.is_finite() {
        return 75;
    }
    raw.round().clamp(0.0, 100.0) as u32
}

/// Returns whether sound effects are enabled globally and for `category`.
pub fn should_play(app: &AppHandle, category: Category) -> bool {
    let Some(settings) = app.try_state::<Settings>() else {
        return category.default_enabled();
    };
    if !read_bool_or(settings.get("island.sound.enabled"), true) {
        return false;
    }
    read_bool_or(
        settings.get(category.setting_key()),
        category.default_enabled(),
    )
}

/// Master sound effects volume percentage (`0..=100`, default `75`).
pub fn volume_percent(app: &AppHandle) -> u32 {
    let Some(settings) = app.try_state::<Settings>() else {
        return 75;
    };
    parse_volume_percent(settings.get("island.sound.volume"))
}

/// One of Windows' sounds by alias (`HKCU\AppEvents\EventLabels`), e.g.
/// "Notification.Reminder"; nothing when the user turned it off.
pub fn system(alias: &str) {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::Media::Audio::{PlaySoundW, SND_ALIAS, SND_ASYNC, SND_NODEFAULT};
        let alias = windows::core::HSTRING::from(alias);
        let _ = PlaySoundW(&alias, None, SND_ALIAS | SND_ASYNC | SND_NODEFAULT);
    }
    #[cfg(not(windows))]
    let _ = alias;
}

/// Plays a Windows sound alias only if `island.sound.enabled`, the category
/// toggle, and non-zero volume permit it.
pub fn system_if_enabled(app: &AppHandle, category: Category, alias: &str) {
    if should_play(app, category) && volume_percent(app) > 0 {
        system(alias);
    }
}

/// Plays an audio file in the background with MCI volume (`0..=100`), optionally
/// gated by `island.sound.*` category settings.
pub fn file_with_volume(
    app: &AppHandle,
    category: Option<Category>,
    path: &Path,
    volume_pct: u32,
) {
    if let Some(cat) = category
        && !should_play(app, cat)
    {
        return;
    }
    let clamped = volume_pct.min(100);
    if clamped == 0 {
        return;
    }
    play_file_inner(path, Some(clamped));
}

fn play_file_inner(path: &Path, volume_pct: Option<u32>) {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let alias = format!("island-sound-{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let path = path.to_string_lossy().replace('"', "");
    std::thread::spawn(move || {
        // `wait` blocks this thread until the end, so the device can be closed.
        if mci(&format!("open \"{path}\" type mpegvideo alias {alias}")) {
            if let Some(pct) = volume_pct {
                let mci_volume = pct.min(100) * 10;
                let _ = mci(&format!("setaudio {alias} volume to {mci_volume}"));
            }
            mci(&format!("play {alias} wait"));
            mci(&format!("close {alias}"));
        } else {
            log::warn!("sound: can't play {path}");
        }
    });
}

/// Plays a soft two-tone alert chime when `island.sound.alerts` is enabled.
pub fn play_alert_chime(app: &AppHandle) {
    if !should_play(app, Category::Alerts) {
        return;
    }
    let vol = volume_percent(app);
    if vol == 0 {
        return;
    }
    let wav = build_alert_chime_wav(vol);
    play_wav_memory(wav);
}

fn play_wav_memory(wav: Vec<u8>) {
    #[cfg(windows)]
    std::thread::spawn(move || unsafe {
        use windows::Win32::Media::Audio::{PlaySoundW, SND_MEMORY, SND_NODEFAULT, SND_SYNC};
        use windows::core::PCWSTR;
        let _ = PlaySoundW(
            PCWSTR(wav.as_ptr() as *const u16),
            None,
            SND_MEMORY | SND_SYNC | SND_NODEFAULT,
        );
    });
    #[cfg(not(windows))]
    let _ = wav;
}

#[cfg(test)]
fn build_click_wav(volume_pct: u32) -> Vec<u8> {
    const SAMPLE_RATE: u32 = 44_100;
    const DURATION_MS: u32 = 18;
    let count = (SAMPLE_RATE * DURATION_MS) / 1000;
    let scale = (volume_pct.min(100) as f32 / 100.0) * 0.22;
    let mut samples = Vec::with_capacity(count as usize);
    for i in 0..count {
        let t = i as f32 / SAMPLE_RATE as f32;
        let progress = i as f32 / count as f32;
        let freq = 1150.0 - 550.0 * progress;
        let env = (1.0 - progress).powi(2);
        let s = (2.0 * std::f32::consts::PI * freq * t).sin() * env * scale;
        samples.push((s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16);
    }
    encode_pcm16_wav(SAMPLE_RATE, &samples)
}

fn build_alert_chime_wav(volume_pct: u32) -> Vec<u8> {
    const SAMPLE_RATE: u32 = 44_100;
    const DURATION_MS: u32 = 260;
    let count = (SAMPLE_RATE * DURATION_MS) / 1000;
    let split = (SAMPLE_RATE * 85) / 1000;
    let scale = (volume_pct.min(100) as f32 / 100.0) * 0.28;
    let mut samples = Vec::with_capacity(count as usize);
    for i in 0..count {
        let t = i as f32 / SAMPLE_RATE as f32;
        let freq = if i < split { 659.25 } else { 880.0 };
        let attack = (i as f32 / (SAMPLE_RATE as f32 * 0.012)).min(1.0);
        let decay = 1.0 - (i as f32 / count as f32);
        let env = attack * decay.powf(1.4);
        let primary = (2.0 * std::f32::consts::PI * freq * t).sin();
        let overtone = 0.25 * (2.0 * std::f32::consts::PI * freq * 2.0 * t).sin();
        let s = (primary + overtone) * 0.8 * env * scale;
        samples.push((s.clamp(-1.0, 1.0) * i16::MAX as f32) as i16);
    }
    encode_pcm16_wav(SAMPLE_RATE, &samples)
}

fn encode_pcm16_wav(sample_rate: u32, samples: &[i16]) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let riff_size = 36 + data_bytes;
    let mut out = Vec::with_capacity(44 + data_bytes as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes()); // PCM chunk size
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM format
    out.extend_from_slice(&1u16.to_le_bytes()); // Mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 2).to_le_bytes()); // Byte rate
    out.extend_from_slice(&2u16.to_le_bytes()); // Block align
    out.extend_from_slice(&16u16.to_le_bytes()); // Bits per sample
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for &sample in samples {
        out.extend_from_slice(&sample.to_le_bytes());
    }
    out
}

#[cfg(windows)]
fn mci(command: &str) -> bool {
    use windows::Win32::Media::Multimedia::mciSendStringW;
    let command = windows::core::HSTRING::from(command);
    unsafe { mciSendStringW(&command, None, None) == 0 }
}

#[cfg(not(windows))]
fn mci(_command: &str) -> bool {
    false
}

/// A sound shipped with the app, written next to its data on first use (MCI
/// plays files, not memory).
pub fn bundled(app: &AppHandle, name: &str, bytes: &[u8]) -> Option<PathBuf> {
    let path = app.path().app_data_dir().ok()?.join("sounds").join(name);
    if std::fs::metadata(&path).is_ok_and(|m| m.len() == bytes.len() as u64) {
        return Some(path);
    }
    std::fs::create_dir_all(path.parent()?).ok()?;
    std::fs::write(&path, bytes).ok()?;
    Some(path)
}

/// Windows' "Open" dialog for an audio file; `None` when cancelled. Blocks
/// until the user picks.
pub fn pick() -> Option<String> {
    crate::dialog::pick_file("Audio (MP3, WAV, WMA)", "*.mp3;*.wav;*.wma")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn volume_percent_clamps_and_defaults() {
        assert_eq!(parse_volume_percent(None), 75);
        assert_eq!(parse_volume_percent(Some(Value::Null)), 75);
        assert_eq!(parse_volume_percent(Some(serde_json::json!(0))), 0);
        assert_eq!(parse_volume_percent(Some(serde_json::json!(42.6))), 43);
        assert_eq!(parse_volume_percent(Some(serde_json::json!(150))), 100);
        assert_eq!(parse_volume_percent(Some(serde_json::json!(-10))), 0);
    }

    #[test]
    fn category_defaults_match_frontend_schema() {
        assert!(Category::Alerts.default_enabled());
        assert!(Category::TimerChimes.default_enabled());
        assert!(!Category::VolumeClicks.default_enabled());
    }

    #[test]
    fn wav_buffers_have_valid_riff_headers() {
        let click = build_click_wav(75);
        assert_eq!(&click[0..4], b"RIFF");
        assert_eq!(&click[8..12], b"WAVE");
        assert!(click.len() > 44);

        let chime = build_alert_chime_wav(75);
        assert_eq!(&chime[0..4], b"RIFF");
        assert_eq!(&chime[8..12], b"WAVE");
        assert!(chime.len() > click.len());
    }

    #[test]
    fn read_bool_or_uses_default_when_missing_or_wrong_type() {
        assert!(read_bool_or(None, true));
        assert!(!read_bool_or(None, false));
        assert!(read_bool_or(Some(serde_json::json!("yes")), true));
        assert!(!read_bool_or(Some(serde_json::json!(false)), true));
        assert!(read_bool_or(Some(serde_json::json!(true)), false));
    }

    #[test]
    fn encode_pcm16_wav_writes_exact_chunk_lengths() {
        let samples = [0i16, 1000, -1000];
        let wav = encode_pcm16_wav(44_100, &samples);
        assert_eq!(wav.len(), 44 + samples.len() * 2);
        let data_size = u32::from_le_bytes(wav[40..44].try_into().unwrap());
        assert_eq!(data_size as usize, samples.len() * 2);
    }
}
