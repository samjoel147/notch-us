export interface ColorFormats {
	hex: string;
	rgb: string;
	hsl: string;
}

function parseAlpha(raw: string | undefined): number {
	if (!raw) return 1;
	const s = raw.trim();
	const val = s.endsWith("%") ? Number.parseFloat(s.slice(0, -1)) / 100 : Number.parseFloat(s);
	if (!Number.isFinite(val)) return 1;
	return Math.max(0, Math.min(1, val));
}

function formatAlpha(a: number): string {
	return String(Math.round(a * 100) / 100);
}

function toHexByte(n: number): string {
	return Math.max(0, Math.min(255, Math.round(n)))
		.toString(16)
		.padStart(2, "0")
		.toUpperCase();
}

function hslToRgb(hDeg: number, sPct: number, lPct: number): [number, number, number] {
	const h = (((hDeg % 360) + 360) % 360) / 360;
	const s = Math.max(0, Math.min(100, sPct)) / 100;
	const l = Math.max(0, Math.min(100, lPct)) / 100;
	if (s === 0) {
		const v = Math.round(l * 255);
		return [v, v, v];
	}
	const hue2rgb = (p: number, q: number, t: number) => {
		let tt = t;
		if (tt < 0) tt += 1;
		if (tt > 1) tt -= 1;
		if (tt < 1 / 6) return p + (q - p) * 6 * tt;
		if (tt < 1 / 2) return q;
		if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
		return p;
	};
	const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
	const p = 2 * l - q;
	return [
		Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
		Math.round(hue2rgb(p, q, h) * 255),
		Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
	];
}

function rgbToHsl(r: number, g: number, b: number): string {
	const rn = r / 255;
	const gn = g / 255;
	const bn = b / 255;
	const max = Math.max(rn, gn, bn);
	const min = Math.min(rn, gn, bn);
	let h = 0;
	let s = 0;
	const l = (max + min) / 2;

	if (max !== min) {
		const d = max - min;
		s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
		switch (max) {
			case rn:
				h = (gn - bn) / d + (gn < bn ? 6 : 0);
				break;
			case gn:
				h = (bn - rn) / d + 2;
				break;
			case bn:
				h = (rn - gn) / d + 4;
				break;
		}
		h /= 6;
	}

	return `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

function formatColorResult(r: number, g: number, b: number, a = 1): ColorFormats {
	const hasAlpha = a < 0.999;
	const baseHex = `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
	const hex = hasAlpha ? `${baseHex}${toHexByte(a * 255)}` : baseHex;
	const rgb = hasAlpha ? `rgba(${r}, ${g}, ${b}, ${formatAlpha(a)})` : `rgb(${r}, ${g}, ${b})`;
	const hslBase = rgbToHsl(r, g, b);
	const hsl = hasAlpha ? hslBase.replace(/^hsl\(/, "hsla(").replace(/\)$/, `, ${formatAlpha(a)})`) : hslBase;
	return { hex, rgb, hsl };
}

/** Detects and converts CSS color codes (HEX, RGB/RGBA, HSL/HSLA) into multi-format conversions. */
export function detectColorFormats(text: string | null | undefined): ColorFormats | null {
	if (!text) return null;
	const trimmed = text.trim();

	// HEX Match (#RGB, #RGBA, #RRGGBB, #RRGGBBAA)
	const hexMatch = trimmed.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
	if (hexMatch) {
		let c = hexMatch[1];
		if (c.length === 3 || c.length === 4) {
			c = c
				.split("")
				.map((x) => x + x)
				.join("");
		}
		const r = Number.parseInt(c.slice(0, 2), 16);
		const g = Number.parseInt(c.slice(2, 4), 16);
		const b = Number.parseInt(c.slice(4, 6), 16);
		const a = c.length === 8 ? Number.parseInt(c.slice(6, 8), 16) / 255 : 1;
		return formatColorResult(r, g, b, a);
	}

	// RGB / RGBA Match
	const rgbMatch = trimmed.match(
		/^rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i,
	);
	if (rgbMatch) {
		const r = Math.min(255, Number.parseInt(rgbMatch[1], 10));
		const g = Math.min(255, Number.parseInt(rgbMatch[2], 10));
		const b = Math.min(255, Number.parseInt(rgbMatch[3], 10));
		const a = parseAlpha(rgbMatch[4]);
		return formatColorResult(r, g, b, a);
	}

	// HSL / HSLA Match
	const hslMatch = trimmed.match(
		/^hsla?\(\s*(-?[\d.]+)(?:deg)?\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i,
	);
	if (hslMatch) {
		const h = Number.parseFloat(hslMatch[1]);
		const s = Number.parseFloat(hslMatch[2]);
		const l = Number.parseFloat(hslMatch[3]);
		if (!Number.isFinite(h) || !Number.isFinite(s) || !Number.isFinite(l)) return null;
		const [r, g, b] = hslToRgb(h, s, l);
		const a = parseAlpha(hslMatch[4]);
		return formatColorResult(r, g, b, a);
	}

	return null;
}

/** Detects CSS color codes (HEX, RGB, HSL) to display a live swatch. */
export function detectColor(text: string | null | undefined): string | null {
	if (!text) return null;
	const trimmed = text.trim();
	return detectColorFormats(trimmed) !== null ? trimmed : null;
}
