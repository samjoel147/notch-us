import { describe, expect, test } from "bun:test";
import { detectColor, detectColorFormats } from "./colors";

describe("clipboard colors", () => {
	test("detects and converts #RRGGBBAA hex with alpha", () => {
		const res = detectColorFormats("#ff000080");
		expect(res).toEqual({
			hex: "#FF000080",
			rgb: "rgba(255, 0, 0, 0.5)",
			hsl: "hsla(0, 100%, 50%, 0.5)",
		});
		expect(detectColor("#ff000080")).toBe("#ff000080");
	});

	test("detects and converts #RGBA shorthand hex", () => {
		const res = detectColorFormats("#0f0c");
		expect(res).toEqual({
			hex: "#00FF00CC",
			rgb: "rgba(0, 255, 0, 0.8)",
			hsl: "hsla(120, 100%, 50%, 0.8)",
		});
	});

	test("detects and converts rgba(...) with decimal or percent alpha", () => {
		expect(detectColorFormats("rgba(56, 189, 248, 0.25)")).toEqual({
			hex: "#38BDF840",
			rgb: "rgba(56, 189, 248, 0.25)",
			hsl: "hsla(198, 93%, 60%, 0.25)",
		});
		expect(detectColorFormats("rgb(255 0 0 / 50%)")).toEqual({
			hex: "#FF000080",
			rgb: "rgba(255, 0, 0, 0.5)",
			hsl: "hsla(0, 100%, 50%, 0.5)",
		});
	});

	test("detects and converts hsl(...) and hsla(...)", () => {
		expect(detectColorFormats("hsl(240, 100%, 50%)")).toEqual({
			hex: "#0000FF",
			rgb: "rgb(0, 0, 255)",
			hsl: "hsl(240, 100%, 50%)",
		});
		expect(detectColorFormats("hsla(120deg, 100%, 50%, 0.4)")).toEqual({
			hex: "#00FF0066",
			rgb: "rgba(0, 255, 0, 0.4)",
			hsl: "hsla(120, 100%, 50%, 0.4)",
		});
	});

	test("returns null for invalid or empty inputs", () => {
		expect(detectColorFormats(null)).toBeNull();
		expect(detectColorFormats(undefined)).toBeNull();
		expect(detectColorFormats("")).toBeNull();
		expect(detectColorFormats("hello world")).toBeNull();
		expect(detectColor("#12345")).toBeNull();
		expect(detectColor("rgb(not a color)")).toBeNull();
		expect(detectColor("hsl(not, a, color)")).toBeNull();
		expect(detectColor("rgb(255 0 0 / 50%)")).toBe("rgb(255 0 0 / 50%)");
		expect(detectColor("hsl(240, 100%, 50%)")).toBe("hsl(240, 100%, 50%)");
	});
});
