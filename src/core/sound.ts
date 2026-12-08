/**
 * Shared frontend sound effects and haptic feedback helper.
 *
 * Reads `soundSettings` (`island.sound.*`) and synthesizes subtle chimes,
 * alert cues, and volume-click feedback via Web Audio API with safe fallbacks
 * for WebView2 and non-browser test environments.
 */

import { useCallback } from "react";
import { getSettings, readSetting, soundSettings, type Values } from "./settings";

export type SoundEffectKind = "chime" | "alert" | "click";

export interface PlaySoundOptions {
	/** Bypass `island.sound.*` enabled/category gates (still scales by volume unless gain is 0). */
	force?: boolean;
	/** Override base gain before master volume scaling (0..1). */
	fallbackGain?: number;
}

const CLICK_THROTTLE_MS = 45;
const DEFAULT_BASE_GAIN: Record<SoundEffectKind, number> = {
	chime: 0.24,
	alert: 0.18,
	click: 0.08,
};

let sharedCtx: AudioContext | null = null;
let lastClickAt = -Infinity;
const hapticListeners = new Set<(kind: SoundEffectKind) => void>();

function nowMs(): number {
	return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}

function getAudioContext(): AudioContext | null {
	if (typeof window === "undefined") return null;
	const AudioCtx =
		window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
	if (!AudioCtx) return null;
	if (!sharedCtx || sharedCtx.state === "closed") {
		sharedCtx = new AudioCtx();
	}
	if (sharedCtx.state === "suspended") {
		sharedCtx.resume().catch(() => {});
	}
	return sharedCtx;
}

/** Pure gating helper for tests and callers. */
export function shouldPlaySoundEffect(kind: SoundEffectKind, all: Values = getSettings()): boolean {
	if (!readSetting(all, soundSettings.enabled)) return false;
	switch (kind) {
		case "chime":
			return readSetting(all, soundSettings.timerChimes);
		case "alert":
			return readSetting(all, soundSettings.alerts);
		case "click":
			return readSetting(all, soundSettings.volumeClicks);
	}
}

/** Master sound volume normalized to `0..1`. */
export function getSoundVolumeScale(all: Values = getSettings()): number {
	const pct = readSetting(all, soundSettings.volume);
	return Math.max(0, Math.min(100, pct)) / 100;
}

/** Subscribe to subtle UI micro-pulse callbacks triggered alongside sound feedback. */
export function subscribeHapticPulse(listener: (kind: SoundEffectKind) => void): () => void {
	hapticListeners.add(listener);
	return () => {
		hapticListeners.delete(listener);
	};
}

/** Triggers a short haptic pulse where supported (graceful no-op in WebView2). */
export function triggerHapticPulse(durationMs = 10, kind: SoundEffectKind = "click"): void {
	try {
		if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
			navigator.vibrate(durationMs);
		}
	} catch {
		// Ignore unsupported or blocked vibration in WebView2 / sandboxed contexts.
	}
	for (const listener of hapticListeners) {
		try {
			listener(kind);
		} catch {
			// Isolate UI pulse listeners.
		}
	}
}

function playSynth(ctx: AudioContext, kind: SoundEffectKind, peakGain: number): void {
	const now = ctx.currentTime;

	if (kind === "click") {
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = "triangle";
		osc.frequency.setValueAtTime(1150, now);
		osc.frequency.exponentialRampToValueAtTime(540, now + 0.018);

		gain.gain.setValueAtTime(Math.max(0.001, peakGain), now);
		gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);

		osc.connect(gain);
		gain.connect(ctx.destination);
		osc.start(now);
		osc.stop(now + 0.022);
		return;
	}

	if (kind === "alert") {
		const osc1 = ctx.createOscillator();
		const osc2 = ctx.createOscillator();
		const gain = ctx.createGain();

		osc1.type = "sine";
		osc1.frequency.setValueAtTime(659.25, now);
		osc1.frequency.setValueAtTime(880, now + 0.08);

		osc2.type = "sine";
		osc2.frequency.setValueAtTime(987.77, now + 0.08);

		gain.gain.setValueAtTime(Math.max(0.001, peakGain), now);
		gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);

		osc1.connect(gain);
		osc2.connect(gain);
		gain.connect(ctx.destination);

		osc1.start(now);
		osc2.start(now + 0.08);
		osc1.stop(now + 0.3);
		osc2.stop(now + 0.3);
		return;
	}

	// "chime" — warm two-tone timer completion chime
	const osc1 = ctx.createOscillator();
	const osc2 = ctx.createOscillator();
	const gain = ctx.createGain();

	osc1.type = "sine";
	osc1.frequency.setValueAtTime(587.33, now);
	osc1.frequency.exponentialRampToValueAtTime(880, now + 0.15);

	osc2.type = "sine";
	osc2.frequency.setValueAtTime(880, now);

	gain.gain.setValueAtTime(Math.max(0.001, peakGain), now);
	gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);

	osc1.connect(gain);
	osc2.connect(gain);
	gain.connect(ctx.destination);

	osc1.start(now);
	osc2.start(now);
	osc1.stop(now + 1.15);
	osc2.stop(now + 1.15);
}

/**
 * Plays a gated, volume-scaled Web Audio sound effect and optional haptic pulse.
 * Returns `true` if audio playback was scheduled, `false` if gated, throttled,
 * or unavailable.
 */
export function playSoundEffect(kind: SoundEffectKind, options?: PlaySoundOptions): boolean {
	const all = getSettings();
	if (!options?.force && !shouldPlaySoundEffect(kind, all)) {
		return false;
	}

	if (kind === "click" && !options?.force) {
		const t = nowMs();
		if (t - lastClickAt < CLICK_THROTTLE_MS) {
			return false;
		}
		lastClickAt = t;
	}

	const baseGain = options?.fallbackGain ?? DEFAULT_BASE_GAIN[kind];
	const scale = getSoundVolumeScale(all);
	const peakGain = baseGain * scale;
	if (peakGain <= 0.0001) {
		return false;
	}

	triggerHapticPulse(kind === "click" ? 6 : 12, kind);

	try {
		const ctx = getAudioContext();
		if (!ctx) return false;
		playSynth(ctx, kind, peakGain);
		return true;
	} catch {
		// Guard against browser autoplay policy or WebView2 audio device restrictions.
		return false;
	}
}

/** Returns a stable callback that plays throttled click feedback on volume changes. */
export function useVolumeClickFeedback(): () => void {
	return useCallback(() => {
		playSoundEffect("click");
	}, []);
}
