import { type RefObject, useCallback, useEffect, useRef } from "react";
import { useTauriEvent } from "../../../core/bridge";
import { LEVEL_EVENT } from "../hooks/useMusic";

export type AmbientSceneId = "aurora" | "nebula" | "ocean" | "minimal" | "pulse";

export interface SonoraFrame {
	/** Low-end / beat punch envelope [0..1] */
	bass: number;
	/** Overall smoothed energy [0..1] */
	energy: number;
	/** High-frequency crest / transient delta [0..1] */
	sparkle: number;
	/** 1 when calm/paused, 0 when intensely energetic */
	stillness: number;
	/** Continuously advancing phase accumulator (radians-like) */
	phase: number;
	playing: boolean;
}

export type SonoraSubscriber = (frame: SonoraFrame) => void;

/**
 * Shared 60fps Audio-Reactive Engine for PROJECT: SONORA.
 *
 * Consumes the single `music://level` peak stream and derives smoothed
 * Bass/Punch, Energy, Sparkle/Crest, and Stillness envelopes in one unified
 * `requestAnimationFrame` loop. Updates CSS custom properties on `rootRef`
 * directly to avoid React re-renders, and notifies canvas subscribers.
 */
export function useSonoraEngine(playing: boolean, rootRef: RefObject<HTMLElement | null>) {
	const rawLevel = useRef(0);
	const prevRaw = useRef(0);
	const lastLevelAt = useRef(0);
	const subscribers = useRef(new Set<SonoraSubscriber>());

	const frameRef = useRef<SonoraFrame>({
		bass: 0,
		energy: 0,
		sparkle: 0,
		stillness: 1,
		phase: 0,
		playing: false,
	});

	useTauriEvent<number>(LEVEL_EVENT, (level) => {
		if (!Number.isFinite(level)) return;
		prevRaw.current = rawLevel.current;
		rawLevel.current = Math.max(0, Math.min(1, level));
		lastLevelAt.current = Date.now();
	});

	const subscribeFrame = useCallback((cb: SonoraSubscriber) => {
		subscribers.current.add(cb);
		return () => {
			subscribers.current.delete(cb);
		};
	}, []);

	useEffect(() => {
		let raf = 0;
		let t = 0;
		let peak = 0.06;
		let avg = 0;
		let bass = frameRef.current.bass;
		let energy = frameRef.current.energy;
		let sparkle = frameRef.current.sparkle;
		let phase = frameRef.current.phase;

		let lastFrameAt = performance.now();
		let lastDrawAt = 0;
		let lastCssAt = 0;
		let prevBassCss = "";
		let prevEnergyCss = "";
		let prevSparkleCss = "";
		let prevStillnessCss = "";
		let disposed = false;

		const tick = () => {
			raf = 0;
			if (disposed || document.hidden) return;
			const frameNow = performance.now();
			// Cap to ~30fps to halve GPU/CPU work while keeping fluid motion.
			if (frameNow - lastDrawAt < 30) {
				raf = requestAnimationFrame(tick);
				return;
			}
			lastDrawAt = frameNow;
			const dtScale = Math.min(3, Math.max(0.25, (frameNow - lastFrameAt) / 16.6667));
			lastFrameAt = frameNow;
			t += dtScale;
			const now = Date.now();
			const hasRealFeed = now - lastLevelAt.current < 260;

			let targetEnergy = 0;
			let targetBass = 0;
			let targetSparkle = 0;

			if (playing) {
				if (hasRealFeed && rawLevel.current > 0.004) {
					const lvl = rawLevel.current;
					peak = Math.max(lvl, peak * 0.996, 0.03);
					avg += (lvl - avg) * 0.06;
					const norm = Math.min(1, lvl / peak);
					const punch = Math.max(0, (lvl - avg) / peak) * 2.4;
					const crest = Math.abs(lvl - prevRaw.current) / peak;

					targetEnergy = Math.min(1, norm * 0.72 + punch * 0.28);
					targetBass = Math.min(1, norm * 0.45 + punch * 0.85);
					targetSparkle = Math.min(1, crest * 2.6 + norm * 0.15);
				} else {
					// Graceful organic breathing fallback when OS session meter is silent or in browser mock mode
					const waveA = 0.34 + 0.18 * Math.sin(t * 0.055);
					const waveB = Math.max(0, Math.sin(t * 0.11)) * 0.25;
					targetEnergy = waveA;
					targetBass = waveA * 0.7 + waveB;
					targetSparkle = 0.15 + Math.max(0, Math.cos(t * 0.17)) * 0.25;
				}
			}

			// Asymmetric attack/release smoothing for organic inertia
			bass += (targetBass - bass) * (targetBass > bass ? 0.32 : 0.08);
			energy += (targetEnergy - energy) * (targetEnergy > energy ? 0.22 : 0.06);
			sparkle += (targetSparkle - sparkle) * (targetSparkle > sparkle ? 0.42 : 0.12);
			const stillness = Math.max(0, Math.min(1, 1 - energy * 0.9));

			phase += 0.014 + energy * 0.036 + bass * 0.022;

			const nextFrame: SonoraFrame = {
				bass,
				energy,
				sparkle,
				stillness,
				phase,
				playing,
			};
			frameRef.current = nextFrame;

			const el = rootRef.current;
			if (el && frameNow - lastCssAt >= 48) {
				lastCssAt = frameNow;
				const b = bass.toFixed(2);
				const e = energy.toFixed(2);
				const s = sparkle.toFixed(2);
				const st = stillness.toFixed(2);
				if (b !== prevBassCss) {
					prevBassCss = b;
					el.style.setProperty("--sonora-bass", b);
				}
				if (e !== prevEnergyCss) {
					prevEnergyCss = e;
					el.style.setProperty("--sonora-energy", e);
				}
				if (s !== prevSparkleCss) {
					prevSparkleCss = s;
					el.style.setProperty("--sonora-sparkle", s);
				}
				if (st !== prevStillnessCss) {
					prevStillnessCss = st;
					el.style.setProperty("--sonora-stillness", st);
				}
			}

			for (const cb of subscribers.current) {
				cb(nextFrame);
			}

			const settled = !playing && bass < 0.004 && energy < 0.004 && sparkle < 0.004;
			if (!settled) {
				raf = requestAnimationFrame(tick);
			}
		};

		const onVisibility = () => {
			if (!disposed && !document.hidden && !raf) {
				lastFrameAt = performance.now();
				raf = requestAnimationFrame(tick);
			}
		};
		document.addEventListener("visibilitychange", onVisibility);

		raf = requestAnimationFrame(tick);
		return () => {
			disposed = true;
			document.removeEventListener("visibilitychange", onVisibility);
			cancelAnimationFrame(raf);
		};
	}, [playing, rootRef]);

	return {
		subscribeFrame,
		getFrame: () => frameRef.current,
	};
}
