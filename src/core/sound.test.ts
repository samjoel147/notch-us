import { describe, expect, test } from "bun:test";
import { getSoundVolumeScale, playSoundEffect, shouldPlaySoundEffect } from "./sound";

describe("sound", () => {
	test("getSoundVolumeScale defaults to 0.75 and clamps to 0..1", () => {
		expect(getSoundVolumeScale({})).toBe(0.75);
		expect(getSoundVolumeScale({ "island.sound.volume": 0 })).toBe(0);
		expect(getSoundVolumeScale({ "island.sound.volume": 50 })).toBe(0.5);
		expect(getSoundVolumeScale({ "island.sound.volume": 150 })).toBe(1);
		expect(getSoundVolumeScale({ "island.sound.volume": -20 })).toBe(0);
	});

	test("shouldPlaySoundEffect respects master enabled and per-category defaults", () => {
		expect(shouldPlaySoundEffect("alert", {})).toBe(true);
		expect(shouldPlaySoundEffect("chime", {})).toBe(true);
		expect(shouldPlaySoundEffect("click", {})).toBe(false);

		expect(shouldPlaySoundEffect("alert", { "island.sound.enabled": false })).toBe(false);
		expect(shouldPlaySoundEffect("chime", { "island.sound.enabled": false })).toBe(false);
		expect(
			shouldPlaySoundEffect("click", {
				"island.sound.enabled": true,
				"island.sound.volumeClicks": true,
			}),
		).toBe(true);
		expect(
			shouldPlaySoundEffect("alert", {
				"island.sound.enabled": true,
				"island.sound.alerts": false,
			}),
		).toBe(false);
	});

	test("playSoundEffect safely returns false in headless environments", () => {
		expect(playSoundEffect("alert")).toBe(false);
		expect(playSoundEffect("click", { force: true })).toBe(false);
	});
});
