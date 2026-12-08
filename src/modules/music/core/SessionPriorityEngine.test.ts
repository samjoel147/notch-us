import { describe, expect, test } from "bun:test";
import type { MusicState } from "../hooks/useMusic";
import type { UniversalMediaState } from "../providers/types";
import { getSessionGraceRemainingMs, resolveMusicStateForSession, selectActiveSession } from "./SessionPriorityEngine";

function makeSession(
	sessionId: string,
	title: string,
	status: "playing" | "paused" | "stopped" = "playing",
	artist = "Artist",
): UniversalMediaState {
	return {
		sessionId,
		source: {
			providerId: "spotify",
			confidence: "VERIFIED",
			applicationId: "Spotify.exe",
			applicationName: "Spotify",
		},
		metadata: {
			title,
			artist,
			album: "Album",
			artwork: `https://example.com/${sessionId}.jpg`,
		},
		playback: {
			status,
			position: 12_000,
			duration: 180_000,
			positionAt: Date.now(),
		},
		capabilities: {
			canPlay: true,
			canPause: true,
			canSkipNext: true,
			canSkipPrevious: false,
			canSeek: true,
			canChangeVolume: true,
		},
		updatedAt: Date.now(),
	};
}

function makeMusic(title: string, artist = "Artist", appId = "Spotify.exe"): MusicState {
	return {
		available: true,
		playing: true,
		title,
		artist,
		album: "Album",
		appId,
		appName: "Spotify",
		positionMs: 12_000,
		positionAt: Date.now(),
		durationMs: 180_000,
		thumbnail: null,
		canNext: true,
		canPrevious: false,
		youtubeId: "yt-123",
		volume: null,
		appVolume: null,
		appIcon: null,
		appDevice: null,
	};
}

describe("SessionPriorityEngine", () => {
	test("returns null when current session is null", () => {
		expect(selectActiveSession(null)).toBeNull();
		expect(getSessionGraceRemainingMs(null)).toBe(0);
	});

	test("retains recently active playing session during grace period when another session is paused", () => {
		const playingA = makeSession("app-a|Track A|Artist A", "Track A", "playing", "Artist A");
		const pausedB = makeSession("app-b|Track B|Artist B", "Track B", "paused", "Artist B");

		const selectedA = selectActiveSession(playingA);
		expect(selectedA?.sessionId).toBe(playingA.sessionId);

		// Switching to a paused different session keeps playingA during the 15s grace window.
		const retained = selectActiveSession(pausedB, false);
		expect(retained?.sessionId).toBe(playingA.sessionId);
		expect(getSessionGraceRemainingMs(pausedB, false)).toBeGreaterThan(0);

		// Pinning bypasses grace retention and selects pausedB immediately.
		expect(getSessionGraceRemainingMs(pausedB, true)).toBe(0);
		const pinned = selectActiveSession(pausedB, true);
		expect(pinned?.sessionId).toBe(pausedB.sessionId);
	});

	test("resolveMusicStateForSession projects retained session metadata onto MusicState", () => {
		const session = makeSession(
			"Other.exe|Retained Song|Retained Artist",
			"Retained Song",
			"paused",
			"Retained Artist",
		);
		const currentMusic = makeMusic("Current Song", "Current Artist", "Spotify.exe");

		const resolved = resolveMusicStateForSession(currentMusic, session);
		expect(resolved.title).toBe("Retained Song");
		expect(resolved.artist).toBe("Retained Artist");
		expect(resolved.playing).toBe(false);
		expect(resolved.youtubeId).toBeNull();

		// Same session returns the original MusicState instance untouched.
		const matching = makeSession(
			"Spotify.exe|Current Song|Current Artist",
			"Current Song",
			"playing",
			"Current Artist",
		);
		expect(resolveMusicStateForSession(currentMusic, matching)).toBe(currentMusic);
	});
});
