import { useEffect } from "react";
import { command, isTauri } from "./bridge";

const PAD = 6;
const IDLE_AFTER = 12;

/**
 * Keeps the backend informed about which parts of the transparent window are
 * interactive. Every element marked with `data-hit` counts; the rects follow
 * animations because they are re-measured while moving and pause at rest.
 */
export function useHitRects() {
	useEffect(() => {
		if (!isTauri) return;
		let frame = 0;
		let raf = 0;
		let still = 0;
		let last = "";
		let disposed = false;

		const wake = () => {
			if (disposed || document.hidden) return;
			still = 0;
			if (!raf) raf = requestAnimationFrame(tick);
		};

		const tick = () => {
			raf = 0;
			if (disposed || document.hidden) return;
			if (frame++ % 2 === 0) {
				const rects = Array.from(document.querySelectorAll<HTMLElement>("[data-hit]")).flatMap((el) => {
					const r = el.getBoundingClientRect();
					if (r.width <= 0 || r.height <= 0 || r.bottom + PAD <= 0) return [];
					if (getComputedStyle(el).opacity === "0") return [];
					return [
						{
							x: Math.round(r.left - PAD),
							y: Math.round(Math.max(0, r.top - PAD)),
							width: Math.round(r.width + PAD * 2),
							height: Math.round(r.height + PAD * 2),
						},
					];
				});
				const key = JSON.stringify(rects);
				if (key !== last) {
					still = 0;
					last = key;
					command("set_hit_rects", { rects });
				} else {
					still++;
				}
			}
			if (still <= IDLE_AFTER) {
				raf = requestAnimationFrame(tick);
			}
		};

		const mo = new MutationObserver(wake);
		mo.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["style", "class"],
		});
		const ro = new ResizeObserver(wake);
		ro.observe(document.body);
		window.addEventListener("pointerenter", wake, { passive: true });
		window.addEventListener("pointerdown", wake, { passive: true });
		window.addEventListener("wheel", wake, { passive: true });
		document.addEventListener("visibilitychange", wake);

		raf = requestAnimationFrame(tick);
		return () => {
			disposed = true;
			cancelAnimationFrame(raf);
			mo.disconnect();
			ro.disconnect();
			window.removeEventListener("pointerenter", wake);
			window.removeEventListener("pointerdown", wake);
			window.removeEventListener("wheel", wake);
			document.removeEventListener("visibilitychange", wake);
		};
	}, []);
}
