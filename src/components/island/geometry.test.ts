import { describe, expect, test } from "bun:test";
import type { Appearance } from "../../core/appearance";
import { geometry, MAX_HEIGHT, maxHeight, STRIP_HEIGHT, variantOf } from "./geometry";

const look = { style: "dynamic", scale: 1 } as Appearance;
const v = variantOf(look);

describe("geometry", () => {
	test("expanded island keeps the module's size plus the tab bar", () => {
		expect(geometry(v, look, "expanded", { width: 620, height: 300 }, undefined).height).toBe(300 + v.tabBar);
	});

	test("a module taller than the window is clamped so its corners stay visible", () => {
		// AI Agents with several agents, the usage chart and four sessions asks for 464 + tab bar.
		const g = geometry(v, look, "expanded", { width: 620, height: 900 }, undefined);
		expect(g.height).toBe(MAX_HEIGHT);
	});

	test("peek has no tab bar and is clamped too", () => {
		expect(geometry(v, look, "peek", { width: 560, height: 200 }, undefined).height).toBe(200);
		expect(geometry(v, look, "peek", { width: 560, height: 900 }, undefined).height).toBe(MAX_HEIGHT);
	});

	test("maxHeight compensates for scale and top gap without exceeding STRIP_HEIGHT headroom", () => {
		expect(maxHeight(1, 0)).toBe(MAX_HEIGHT);
		expect(maxHeight(1.15, 0)).toBe(MAX_HEIGHT);
		expect(maxHeight(1.15, 20)).toBe(Math.floor((STRIP_HEIGHT - 80) / 1.15 - 20));
		expect(maxHeight(1.25, 0)).toBe(Math.floor((STRIP_HEIGHT - 80) / 1.25));
		expect(maxHeight(0.85, 0)).toBe(MAX_HEIGHT);
		expect(maxHeight(0, 0)).toBe(MAX_HEIGHT);
		expect(maxHeight(Number.NaN, 0)).toBe(MAX_HEIGHT);
		expect(maxHeight(1, 600)).toBe(120);
	});

	test("geometry clamps tall panels so scaled height fits inside STRIP_HEIGHT", () => {
		const scaledLook = { style: "windows", tabsPosition: "bottom", scale: 1.25 } as Appearance;
		const wv = variantOf(scaledLook);
		const g = geometry(wv, scaledLook, "expanded", { width: 620, height: 900 }, undefined);
		expect(g.height).toBe(maxHeight(1.25, wv.top));
		expect(g.height).toBeLessThan(MAX_HEIGHT);
		expect((g.height + wv.top) * 1.25).toBeLessThan(STRIP_HEIGHT);
	});
});
