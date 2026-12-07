import { useEffect, useRef } from "react";
import type { SonoraSubscriber } from "../visuals/SonoraEngine";

interface FingerprintVisualizerProps {
	primaryColor: string;
	secondaryColor: string;
	subscribeFrame: (cb: SonoraSubscriber) => () => void;
	width?: number;
	height?: number;
	className?: string;
}

/**
 * Audio Fingerprint Visualizer — Organic harmonic waveform signature.
 * Shares the single `SonoraEngine` 60fps RAF loop and renders 3 layered
 * glowing curves responding to bass, mid energy, and high-frequency sparkle.
 */
export function FingerprintVisualizer({
	primaryColor,
	secondaryColor,
	subscribeFrame,
	width = 64,
	height = 20,
	className = "",
}: FingerprintVisualizerProps) {
	const canvasRef = useRef<HTMLCanvasElement>(null);

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		return subscribeFrame((frame) => {
			const w = canvas.width;
			const h = canvas.height;
			const midY = h / 2;
			ctx.clearRect(0, 0, w, h);

			const bands = [
				{ color: primaryColor, amp: 2 + frame.bass * 7.5, freq: 0.085, speed: 1.0, alpha: 0.9, width: 1.8 },
				{ color: secondaryColor, amp: 1.5 + frame.energy * 5.5, freq: 0.14, speed: -1.3, alpha: 0.65, width: 1.3 },
				{ color: "#ffffff", amp: 0.8 + frame.sparkle * 4.2, freq: 0.23, speed: 2.1, alpha: 0.4, width: 1.0 },
			];

			for (const b of bands) {
				ctx.beginPath();
				ctx.strokeStyle = b.color;
				ctx.lineWidth = b.width;
				ctx.globalAlpha = frame.playing ? b.alpha : b.alpha * 0.35;
				ctx.lineCap = "round";

				for (let x = 0; x <= w; x += 2) {
					// Hanning-like envelope tapers waveform cleanly at left/right edges
					const edge = Math.sin((x / w) * Math.PI);
					const y = midY + Math.sin(x * b.freq + frame.phase * b.speed) * b.amp * edge;
					if (x === 0) ctx.moveTo(x, y);
					else ctx.lineTo(x, y);
				}
				ctx.stroke();
			}
			ctx.globalAlpha = 1;
		});
	}, [primaryColor, secondaryColor, subscribeFrame]);

	return (
		<canvas
			ref={canvasRef}
			width={width * 2}
			height={height * 2}
			style={{ width, height }}
			className={`pointer-events-none ${className}`}
		/>
	);
}
