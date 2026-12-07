import { useEffect, useMemo, useRef } from "react";
import type { AmbientSceneId, SonoraSubscriber } from "./SonoraEngine";

export interface FluidMeshCanvasProps {
	/** Primary vibrant color extracted from artwork */
	primaryColor?: string;
	/** Secondary / complementary color extracted from artwork */
	secondaryColor?: string;
	/** Precomputed dynamic fluid mesh multi-point gradient */
	meshBackground?: string;
	/** Master opacity scalar [0.0 - 1.0] */
	opacity?: number;
	/** Sonora Ambient Scene personality */
	scene?: AmbientSceneId;
	/** Shared 60fps SonoraEngine frame subscription */
	subscribeFrame?: (cb: SonoraSubscriber) => () => void;
	/** Optional additional CSS classes */
	className?: string;
}

interface Particle {
	x: number;
	y: number;
	vx: number;
	vy: number;
	r: number;
	alpha: number;
	phase: number;
}

function createParticles(count: number): Particle[] {
	return Array.from({ length: count }, (_, i) => ({
		x: ((i * 73) % 100) / 100,
		y: ((i * 41 + 17) % 100) / 100,
		vx: ((i % 5) - 2) * 0.0004 || 0.0003,
		vy: -0.0003 - (i % 4) * 0.00018,
		r: 0.9 + (i % 4) * 0.55,
		alpha: 0.25 + (i % 5) * 0.12,
		phase: i * 0.85,
	}));
}

/**
 * Living Album Universe — Whole-Surface Atmospheric Environment.
 * Combines multi-stop artwork gradients with a shared-RAF canvas particle/wave layer
 * tailored to the selected Ambient Scene (`aurora`, `nebula`, `ocean`, `minimal`, `pulse`).
 */
export function FluidMeshCanvas({
	primaryColor = "#8b5cf6",
	secondaryColor = "#ec4899",
	meshBackground,
	opacity = 1,
	scene = "aurora",
	subscribeFrame,
	className = "",
}: FluidMeshCanvasProps) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const particlesRef = useRef<Particle[] | null>(null);
	if (!particlesRef.current) particlesRef.current = createParticles(26);

	const backgroundStyle = useMemo(() => {
		if (scene === "minimal") {
			return `radial-gradient(circle at 22% 45%, color-mix(in srgb, ${primaryColor} 16%, transparent) 0%, transparent 65%)`;
		}
		if (scene === "ocean") {
			return [
				`radial-gradient(ellipse 80% 70% at 25% 85%, color-mix(in srgb, ${primaryColor} 28%, transparent) 0%, transparent 72%)`,
				`radial-gradient(ellipse 75% 65% at 80% 30%, color-mix(in srgb, ${secondaryColor} 20%, transparent) 0%, transparent 70%)`,
			].join(", ");
		}
		if (scene === "nebula") {
			return [
				`radial-gradient(circle at 18% 42%, color-mix(in srgb, ${primaryColor} 32%, transparent) 0%, transparent 65%)`,
				`radial-gradient(circle at 78% 60%, color-mix(in srgb, ${secondaryColor} 26%, transparent) 0%, transparent 68%)`,
				`radial-gradient(ellipse 90% 50% at 50% 10%, color-mix(in srgb, ${secondaryColor} 12%, transparent) 0%, transparent 65%)`,
			].join(", ");
		}
		if (scene === "pulse") {
			return [
				`radial-gradient(circle at 20% 50%, color-mix(in srgb, ${primaryColor} 36%, transparent) 0%, transparent 62%)`,
				`radial-gradient(ellipse 70% 70% at 85% 50%, color-mix(in srgb, ${secondaryColor} 20%, transparent) 0%, transparent 70%)`,
			].join(", ");
		}
		if (meshBackground) return meshBackground;

		return [
			`radial-gradient(ellipse 65% 85% at 18% 36%, color-mix(in srgb, ${primaryColor} 28%, transparent) 0%, transparent 72%)`,
			`radial-gradient(ellipse 75% 70% at 84% 68%, color-mix(in srgb, ${secondaryColor} 18%, transparent) 0%, transparent 70%)`,
			`radial-gradient(circle at 50% 100%, color-mix(in srgb, ${primaryColor} 12%, transparent) 0%, transparent 60%)`,
		].join(", ");
	}, [meshBackground, primaryColor, secondaryColor, scene]);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || !subscribeFrame) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		if (scene === "minimal") {
			ctx.clearRect(0, 0, canvas.width, canvas.height);
			return;
		}

		return subscribeFrame((frame) => {
			const w = canvas.width;
			const h = canvas.height;
			ctx.clearRect(0, 0, w, h);

			if (scene === "nebula") {
				const driftBoost = 1 + frame.energy * 3.5;
				const sparkleBoost = 0.35 + frame.sparkle * 1.15;
				for (const p of particlesRef.current ?? []) {
					p.x = (p.x + p.vx * driftBoost + 1) % 1;
					p.y = (p.y + p.vy * driftBoost + 1) % 1;
					const twinkle = 0.55 + 0.45 * Math.sin(frame.phase * 1.6 + p.phase);
					ctx.globalAlpha = Math.min(0.9, p.alpha * sparkleBoost * twinkle);
					ctx.fillStyle = p.phase % 2 > 1 ? primaryColor : secondaryColor;
					ctx.beginPath();
					ctx.arc(p.x * w, p.y * h, p.r * (1 + frame.bass * 0.45), 0, Math.PI * 2);
					ctx.fill();
				}
				ctx.globalAlpha = 1;
				return;
			}

			if (scene === "ocean") {
				// Slow, deep underwater wave ribbons reacting to bass
				const layers = [
					{ color: primaryColor, amp: 10 + frame.bass * 18, speed: 0.55, yBase: h * 0.72, alpha: 0.16 },
					{ color: secondaryColor, amp: 8 + frame.energy * 14, speed: -0.4, yBase: h * 0.8, alpha: 0.12 },
				];
				for (const layer of layers) {
					ctx.globalAlpha = layer.alpha;
					ctx.fillStyle = layer.color;
					ctx.beginPath();
					ctx.moveTo(0, h);
					for (let x = 0; x <= w; x += 14) {
						const y = layer.yBase + Math.sin(x * 0.015 + frame.phase * layer.speed) * layer.amp;
						ctx.lineTo(x, y);
					}
					ctx.lineTo(w, h);
					ctx.closePath();
					ctx.fill();
				}
				ctx.globalAlpha = 1;
				return;
			}

			if (scene === "pulse") {
				// Concentric beat-reactive pulse halo anchored near artwork
				const cx = w * 0.14;
				const cy = h * 0.5;
				const radius = 38 + frame.bass * 95;
				const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, radius);
				grad.addColorStop(0, primaryColor);
				grad.addColorStop(0.55, secondaryColor);
				grad.addColorStop(1, "transparent");
				ctx.globalAlpha = 0.14 + frame.bass * 0.28;
				ctx.fillStyle = grad;
				ctx.beginPath();
				ctx.arc(cx, cy, radius, 0, Math.PI * 2);
				ctx.fill();
				ctx.globalAlpha = 1;
				return;
			}

			// Default "aurora": flowing northern-light gradient ribbons
			ctx.globalAlpha = 0.14 + frame.energy * 0.14;
			const g = ctx.createLinearGradient(0, 0, w, h);
			g.addColorStop(0, primaryColor);
			g.addColorStop(1, secondaryColor);
			ctx.fillStyle = g;
			ctx.beginPath();
			ctx.moveTo(0, h * 0.35);
			for (let x = 0; x <= w; x += 18) {
				const wave =
					Math.sin(x * 0.012 + frame.phase * 0.7) * (12 + frame.bass * 18) +
					Math.cos(x * 0.024 - frame.phase * 0.45) * (6 + frame.sparkle * 10);
				ctx.lineTo(x, h * 0.48 + wave);
			}
			ctx.lineTo(w, h);
			ctx.lineTo(0, h);
			ctx.closePath();
			ctx.fill();
			ctx.globalAlpha = 1;
		});
	}, [primaryColor, secondaryColor, scene, subscribeFrame]);

	return (
		<div
			className={`notch-music-player__fluid-canvas pointer-events-none -z-20 overflow-hidden transition-[background,opacity] duration-900 ease-[cubic-bezier(0.16,1,0.3,1)] ${className}`}
			style={{
				background: backgroundStyle,
				opacity,
			}}
			aria-hidden="true"
		>
			<canvas
				ref={canvasRef}
				width={560}
				height={220}
				className="pointer-events-none absolute inset-0 size-full opacity-85 mix-blend-screen"
			/>
		</div>
	);
}
