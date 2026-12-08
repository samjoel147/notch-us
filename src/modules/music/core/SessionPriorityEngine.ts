import type { MusicState } from "../hooks/useMusic";
import type { UniversalMediaState } from "../providers/types";

interface SessionRecord {
	state: UniversalMediaState;
	lastActiveTime: number;
	lastInteractedTime: number;
}

const MAX_SESSIONS = 32;
const GRACE_MS = 15_000;
const sessions = new Map<string, SessionRecord>();
let activeSessionId: string | null = null;
let lastSwitchTime = 0;
const HYSTERESIS_MS = 600;

export function recordSession(state: UniversalMediaState): void {
	const now = Date.now();
	const existing = sessions.get(state.sessionId);
	if (!existing && sessions.size >= MAX_SESSIONS) {
		const oldest = sessions.keys().next().value;
		if (oldest !== undefined) sessions.delete(oldest);
	}

	sessions.set(state.sessionId, {
		state,
		lastActiveTime: state.playback.status === "playing" ? now : (existing?.lastActiveTime ?? now),
		lastInteractedTime: existing?.lastInteractedTime ?? now,
	});
}

export function recordInteraction(sessionId: string): void {
	const rec = sessions.get(sessionId);
	if (rec) {
		rec.lastInteractedTime = Date.now();
	}
}

export function getSessionGraceRemainingMs(current: UniversalMediaState | null, isPinned = false): number {
	if (!current || isPinned || current.playback.status === "playing") return 0;
	if (!activeSessionId || activeSessionId === current.sessionId) return 0;
	const rec = sessions.get(activeSessionId);
	if (!rec) return 0;
	return Math.max(0, GRACE_MS - (Date.now() - rec.lastActiveTime));
}

export function selectActiveSession(current: UniversalMediaState | null, isPinned = false): UniversalMediaState | null {
	if (!current) return null;

	const now = Date.now();
	recordSession(current);

	if (isPinned) {
		activeSessionId = current.sessionId;
		return current;
	}

	// Playing session always takes priority
	if (current.playback.status === "playing") {
		if (activeSessionId !== current.sessionId) {
			if (now - lastSwitchTime > HYSTERESIS_MS || !activeSessionId) {
				activeSessionId = current.sessionId;
				lastSwitchTime = now;
			}
		}
		return current;
	}

	// If paused and a different session was active recently, keep it within grace period.
	if (activeSessionId && activeSessionId !== current.sessionId) {
		const rec = sessions.get(activeSessionId);
		if (rec && now - rec.lastActiveTime < GRACE_MS) {
			return rec.state;
		}
	}

	activeSessionId = current.sessionId;
	return current;
}

/** Projects a retained/selected `UniversalMediaState` back onto `MusicState` so lyrics, compact, and video stay in sync. */
export function resolveMusicStateForSession(music: MusicState, session: UniversalMediaState): MusicState {
	if (`${music.appId}|${music.title}|${music.artist}` === session.sessionId) {
		return music;
	}
	return {
		...music,
		playing: session.playback.status === "playing",
		title: session.metadata.title,
		artist: session.metadata.artist ?? "",
		album: session.metadata.album ?? "",
		appId: session.source.applicationId ?? music.appId,
		appName: session.source.applicationName ?? music.appName,
		positionMs: session.playback.position,
		positionAt: Date.now(),
		durationMs: session.playback.duration ?? 0,
		thumbnail: session.metadata.artwork ?? music.thumbnail,
		canNext: session.capabilities.canSkipNext,
		canPrevious: session.capabilities.canSkipPrevious,
		youtubeId: null,
	};
}
