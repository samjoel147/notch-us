import type { UniversalMediaState } from "../providers/types";

interface SessionRecord {
	state: UniversalMediaState;
	lastActiveTime: number;
	lastInteractedTime: number;
}

const MAX_SESSIONS = 32;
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
		if (rec && now - rec.lastActiveTime < 15_000) {
			return rec.state;
		}
	}

	activeSessionId = current.sessionId;
	return current;
}
