import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	computeCycleBeads,
	computeNextPhase,
	loadSavedRounds,
	POMODORO_STORAGE_KEY,
	pauseAllPhases,
	saveRounds,
	todayKey,
} from "./timer";

function installMemoryStorage(): Storage {
	const store = new Map<string, string>();
	const mockStorage: Storage = {
		get length() {
			return store.size;
		},
		clear: () => store.clear(),
		getItem: (k: string) => store.get(k) ?? null,
		key: (index: number) => [...store.keys()][index] ?? null,
		removeItem: (k: string) => void store.delete(k),
		setItem: (k: string, v: string) => void store.set(k, v),
	};
	Object.defineProperty(globalThis, "localStorage", {
		value: mockStorage,
		configurable: true,
		writable: true,
	});
	return mockStorage;
}

describe("pomodoro timer helpers", () => {
	const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	let storage: Storage;

	beforeEach(() => {
		storage = installMemoryStorage();
	});

	afterEach(() => {
		if (originalDescriptor) {
			Object.defineProperty(globalThis, "localStorage", originalDescriptor);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	});

	test("computeCycleBeads handles 0 rounds, exact cycle end, and >12 bead scaling", () => {
		expect(computeCycleBeads(0, 4)).toEqual({
			cycleTotal: 4,
			completedInCycle: 0,
			beadCount: 4,
			litBeads: 0,
		});
		expect(computeCycleBeads(3, 4)).toEqual({
			cycleTotal: 4,
			completedInCycle: 3,
			beadCount: 4,
			litBeads: 3,
		});
		expect(computeCycleBeads(4, 4)).toEqual({
			cycleTotal: 4,
			completedInCycle: 4,
			beadCount: 4,
			litBeads: 4,
		});
		expect(computeCycleBeads(12, 24)).toEqual({
			cycleTotal: 24,
			completedInCycle: 12,
			beadCount: 12,
			litBeads: 6,
		});
	});

	test("computeNextPhase resets rounds across midnight rollover and advances cycle on work skip/finish", () => {
		const res1 = computeNextPhase("work", { date: "2026-12-07", rounds: 3 }, 4, "2026-12-08");
		expect(res1).toEqual({ nextPhase: "break", nextRounds: 1, resetDay: false });

		const res2 = computeNextPhase("work", { date: "2026-12-08", rounds: 3 }, 4, "2026-12-08");
		expect(res2).toEqual({ nextPhase: "longBreak", nextRounds: 4, resetDay: false });

		const resBreak = computeNextPhase("break", { date: "2026-12-07", rounds: 3 }, 4, "2026-12-08");
		expect(resBreak).toEqual({ nextPhase: "work", nextRounds: 0, resetDay: true });
	});

	test("loadSavedRounds discards stale yesterday rounds and loads today's saved rounds", () => {
		const today = todayKey(new Date(2026, 11, 8));
		expect(today).toBe("2026-12-08");

		saveRounds("2026-12-07", 5);
		expect(loadSavedRounds("2026-12-08")).toEqual({ date: "2026-12-08", rounds: 0 });

		storage.setItem(POMODORO_STORAGE_KEY, JSON.stringify({ date: "2026-12-08", rounds: 3 }));
		expect(loadSavedRounds("2026-12-08")).toEqual({ date: "2026-12-08", rounds: 3 });
	});

	test("pauseAllPhases clears running and endsAt when module is disabled", () => {
		const now = 1_000_000;
		const next = pauseAllPhases(
			{
				work: { remaining: 60_000, total: 60_000, endsAt: now + 25_000, running: true, done: false, doneAt: null },
				break: { remaining: 30_000, total: 30_000, endsAt: null, running: false, done: false, doneAt: null },
				longBreak: { remaining: 90_000, total: 90_000, endsAt: null, running: false, done: false, doneAt: null },
			},
			now,
		);
		expect(next.work.running).toBe(false);
		expect(next.work.endsAt).toBeNull();
		expect(next.work.remaining).toBe(25_000);
	});
});
