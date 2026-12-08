import type { PomodoroPhase } from "./types";

export const MINUTE_MS = 60_000;
export const POMODORO_STORAGE_KEY = "island-pomodoro-rounds";

export interface PhaseState {
	remaining: number;
	total: number;
	endsAt: number | null;
	running: boolean;
	done: boolean;
	doneAt: number | null;
}

export interface DailyRounds {
	date: string;
	rounds: number;
}

export function todayKey(now: Date = new Date()): string {
	return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function loadSavedRounds(today: string = todayKey()): DailyRounds {
	try {
		if (typeof localStorage === "undefined") return { date: today, rounds: 0 };
		const raw = localStorage.getItem(POMODORO_STORAGE_KEY);
		if (!raw) return { date: today, rounds: 0 };
		const parsed = JSON.parse(raw) as { date?: unknown; rounds?: unknown };
		if (parsed.date === today && typeof parsed.rounds === "number" && Number.isFinite(parsed.rounds)) {
			return { date: today, rounds: Math.max(0, Math.floor(parsed.rounds)) };
		}
	} catch {
		// Ignore storage errors
	}
	return { date: today, rounds: 0 };
}

export function saveRounds(date: string, rounds: number): void {
	try {
		if (typeof localStorage === "undefined") return;
		localStorage.setItem(POMODORO_STORAGE_KEY, JSON.stringify({ date, rounds }));
	} catch {
		// Ignore storage errors in private browsing/sandboxes
	}
}

export function computeNextPhase(
	currentPhase: PomodoroPhase,
	dailyRounds: DailyRounds,
	roundsBeforeLong: number,
	today: string = todayKey(),
): { nextPhase: PomodoroPhase; nextRounds: number; resetDay: boolean } {
	const isWork = currentPhase === "work";
	const dayChanged = dailyRounds.date !== today;
	const baseRounds = dayChanged ? 0 : dailyRounds.rounds;
	const nextRounds = isWork ? baseRounds + 1 : baseRounds;
	const cycleLen = Math.max(1, roundsBeforeLong);
	const nextPhase: PomodoroPhase = isWork ? (nextRounds % cycleLen === 0 ? "longBreak" : "break") : "work";
	return { nextPhase, nextRounds, resetDay: dayChanged && !isWork };
}

export function computeCycleBeads(rounds: number, roundsBeforeLong: number) {
	const cycleTotal = Math.max(1, roundsBeforeLong);
	const completedInCycle = rounds === 0 ? 0 : rounds % cycleTotal === 0 ? cycleTotal : rounds % cycleTotal;
	const beadCount = Math.min(cycleTotal, 12);
	const litBeads =
		cycleTotal === beadCount ? completedInCycle : Math.round((completedInCycle / cycleTotal) * beadCount);
	return { cycleTotal, completedInCycle, beadCount, litBeads };
}

export function pauseAllPhases(
	prev: Record<PomodoroPhase, PhaseState>,
	now: number = Date.now(),
): Record<PomodoroPhase, PhaseState> {
	let changed = false;
	const next = { ...prev };
	for (const p of ["work", "break", "longBreak"] as const) {
		const cur = prev[p];
		if (cur.running || cur.endsAt !== null) {
			const rem = cur.endsAt ? Math.max(0, cur.endsAt - now) : cur.remaining;
			next[p] = {
				...cur,
				remaining: rem,
				endsAt: null,
				running: false,
			};
			changed = true;
		}
	}
	return changed ? next : prev;
}
