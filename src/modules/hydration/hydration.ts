export const HYDRATION_STORAGE_KEY = "hydration.dailyIntake";
export const ML_PER_GLASS = 250;
export const ML_PRESETS = [250, 350, 500, 750] as const;

export interface StoredIntake {
	date: string;
	ml: number;
}

export function getTodayStr(d: Date = new Date()): string {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

export function readStoredIntake(today: string = getTodayStr()): StoredIntake {
	try {
		if (typeof localStorage === "undefined") return { date: today, ml: 0 };
		const raw = localStorage.getItem(HYDRATION_STORAGE_KEY);
		if (raw) {
			const parsed = JSON.parse(raw) as { date?: unknown; ml?: unknown; count?: unknown };
			if (parsed && parsed.date === today) {
				if (typeof parsed.ml === "number" && Number.isFinite(parsed.ml)) {
					return { date: today, ml: Math.max(0, Math.round(parsed.ml)) };
				}
				if (typeof parsed.count === "number" && Number.isFinite(parsed.count)) {
					return { date: today, ml: Math.max(0, Math.round(parsed.count * ML_PER_GLASS)) };
				}
			}
		}
	} catch (e) {
		console.warn("Failed to read hydration daily intake:", e);
	}
	return { date: today, ml: 0 };
}

export function mlToGlasses(ml: number): number {
	if (!Number.isFinite(ml)) return 0;
	return Number((Math.max(0, ml) / ML_PER_GLASS).toFixed(1));
}

export function calculateProgressPct(intakeMl: number, goalGlasses: number): number {
	if (!Number.isFinite(intakeMl) || !Number.isFinite(goalGlasses)) return 0;
	const goalMl = Math.max(1, goalGlasses) * ML_PER_GLASS;
	return Math.min(100, Math.max(0, Math.round((Math.max(0, intakeMl) / goalMl) * 100)));
}

export function remainingLabel(deadline: number, now: number): string {
	const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const rest = String(seconds % 60).padStart(2, "0");
	return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}
