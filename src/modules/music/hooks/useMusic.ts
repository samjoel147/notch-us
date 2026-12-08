import { useEffect, useState } from "react";
import { providerAction, useProvider } from "../../../core/bridge";

/** Mirrors `MusicState` in `src-tauri/src/providers/music/mod.rs`. */
export interface MusicState {
	available: boolean;
	playing: boolean;
	title: string;
	artist: string;
	album: string;
	appId: string;
	appName: string;
	positionMs: number;
	positionAt: number;
	durationMs: number;
	thumbnail: string | null;
	canNext: boolean;
	canPrevious: boolean;
	/** The YouTube video a browser is playing, once identified. */
	youtubeId: string | null;
	/** The computer's volume (default output device). */
	volume: Volume | null;
	/** The player's own volume in the Windows mixer, and its icon. */
	appVolume: Volume | null;
	appIcon: string | null;
	/** Spotify playing on another device: its name (the app volume is that device's). */
	appDevice: string | null;
	/** Every active application with an audio session. */
	apps?: AppVolumeSession[];
	/** Active audio output endpoints. */
	devices?: AudioDevice[];
}

export type AudioDeviceKind = "headphones" | "speakers" | "display" | "bluetooth";

export interface AudioDevice {
	id: string;
	name: string;
	kind: AudioDeviceKind;
	isDefault: boolean;
}

export interface AppVolumeSession {
	pid: number;
	name: string;
	icon: string | null;
	level: number;
	muted: boolean;
}

export interface Volume {
	/** 0–1. */
	level: number;
	muted: boolean;
}

export const MUSIC_PROVIDER = "music";
export const LEVEL_EVENT = "music://level";

/** How long a paused track keeps its spot in the compact island. */
const PAUSE_GRACE_MS = 15_000;

/** `focus` brings the player's window to the front. */
export const musicAction = (action: "toggle" | "next" | "previous" | "seek" | "focus", payload?: number) =>
	providerAction(MUSIC_PROVIDER, action, payload);

export const setVolume = (
	change: ({ target: "system" } | { target: "app"; appId: string } | { target: "pid"; pid: number }) & Partial<Volume>,
) => providerAction(MUSIC_PROVIDER, "volume", change);

export const setAudioDevice = (deviceId: string) => providerAction(MUSIC_PROVIDER, "device", { deviceId });

let sharedLastPlayingAt = 0;

export function useMusic() {
	const music = useProvider<MusicState>(MUSIC_PROVIDER);
	const [, force] = useState(0);

	// Keep pause anchor fresh while playing, and initialize synchronously on paused mount.
	if (music?.playing) {
		sharedLastPlayingAt = Date.now();
	} else if (music?.available && sharedLastPlayingAt === 0) {
		sharedLastPlayingAt = Date.now();
	} else if (!music?.available) {
		sharedLastPlayingAt = 0;
	}

	// Re-render when the pause grace period runs out.
	useEffect(() => {
		if (!music?.available || music.playing) return;
		const anchor = sharedLastPlayingAt;
		if (anchor <= 0) return;
		const left = PAUSE_GRACE_MS - (Date.now() - anchor);
		if (left <= 0) return;
		const t = window.setTimeout(() => force((n) => n + 1), left + 50);
		return () => window.clearTimeout(t);
	}, [music?.available, music?.playing]);

	const anchor = music?.playing ? Date.now() : sharedLastPlayingAt;
	const recentlyPlayed = anchor > 0 && Date.now() - anchor < PAUSE_GRACE_MS;
	const active = !!music?.available && (music.playing || recentlyPlayed);
	return { music, active };
}

/** Current playback position, extrapolated between backend updates. */
export function useLivePosition(music: MusicState | undefined) {
	const [now, setNow] = useState(() => Date.now());
	// biome-ignore lint/correctness/useExhaustiveDependencies: sync timestamp immediately on backend position updates
	useEffect(() => {
		setNow(Date.now());
		if (!music?.playing) return;
		const t = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(t);
	}, [music?.playing, music?.positionAt]);

	if (!music) return 0;
	const elapsed = music.playing ? Math.max(0, now - music.positionAt) : 0;
	const pos = music.positionMs + elapsed;
	return music.durationMs ? Math.min(pos, music.durationMs) : pos;
}

export function formatTime(ms: number) {
	const s = Math.floor(ms / 1000);
	const m = Math.floor(s / 60);
	const h = Math.floor(m / 60);
	const ss = String(s % 60).padStart(2, "0");
	return h ? `${h}:${String(m % 60).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
