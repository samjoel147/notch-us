import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	calculateProgressPct,
	getTodayStr,
	HYDRATION_STORAGE_KEY,
	mlToGlasses,
	readStoredIntake,
	remainingLabel,
} from "./hydration";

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

describe("hydration helpers", () => {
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

	test("readStoredIntake resets intake across midnight and migrates legacy glass counts", () => {
		expect(getTodayStr(new Date(2026, 11, 8))).toBe("2026-12-08");

		storage.setItem(HYDRATION_STORAGE_KEY, JSON.stringify({ date: "2026-12-07", ml: 1500 }));
		expect(readStoredIntake("2026-12-08")).toEqual({ date: "2026-12-08", ml: 0 });

		storage.setItem(HYDRATION_STORAGE_KEY, JSON.stringify({ date: "2026-12-08", count: 3 }));
		expect(readStoredIntake("2026-12-08")).toEqual({ date: "2026-12-08", ml: 750 });

		storage.setItem(HYDRATION_STORAGE_KEY, JSON.stringify({ date: "2026-12-08", ml: 600 }));
		expect(readStoredIntake("2026-12-08")).toEqual({ date: "2026-12-08", ml: 600 });
	});

	test("mlToGlasses and calculateProgressPct convert ml presets accurately and clamp 0..100", () => {
		expect(mlToGlasses(250)).toBe(1);
		expect(mlToGlasses(350)).toBe(1.4);
		expect(mlToGlasses(500)).toBe(2);
		expect(mlToGlasses(-100)).toBe(0);
		expect(mlToGlasses(Number.NaN)).toBe(0);
		expect(mlToGlasses(Number.POSITIVE_INFINITY)).toBe(0);
		expect(mlToGlasses(Number.NEGATIVE_INFINITY)).toBe(0);

		expect(calculateProgressPct(0, 8)).toBe(0);
		expect(calculateProgressPct(1000, 8)).toBe(50);
		expect(calculateProgressPct(2500, 8)).toBe(100);
		expect(calculateProgressPct(Number.NaN, 8)).toBe(0);
		expect(calculateProgressPct(500, Number.NaN)).toBe(0);
		expect(calculateProgressPct(Number.POSITIVE_INFINITY, 8)).toBe(0);
		expect(calculateProgressPct(500, Number.POSITIVE_INFINITY)).toBe(0);
	});

	test("remainingLabel formats seconds, minutes, and hours cleanly", () => {
		expect(remainingLabel(1000, 1000)).toBe("0:00");
		expect(remainingLabel(310_000, 1000)).toBe("5:09");
		expect(remainingLabel(3_724_000, 1000)).toBe("1:02:03");
	});
});
