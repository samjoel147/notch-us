import { motion } from "motion/react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { cn } from "../../../core/cn";
import { useIsland } from "../../../core/island";
import { formatTime, musicAction } from "../hooks/useMusic";
import { useMusicTheme } from "../themes/theme.provider";

interface MusicProgressProps {
	position: number;
	duration?: number;
	canSeek: boolean;
	accentGradient?: string;
}

export function MusicProgress({ position, duration, canSeek, accentGradient }: MusicProgressProps) {
	const theme = useMusicTheme();
	const island = useIsland();
	const [hovering, setHovering] = useState(false);
	const [hoverRatio, setHoverRatio] = useState<number | null>(null);
	const [dragging, setDragging] = useState(false);
	const [dragRatio, setDragRatio] = useState<number | null>(null);
	const [seekHoldRatio, setSeekHoldRatio] = useState<number | null>(null);
	const [showTotal, setShowTotal] = useState(false);
	const trackRef = useRef<HTMLDivElement>(null);
	const seekHoldTimer = useRef<number | undefined>(undefined);

	useEffect(
		() => () => {
			window.clearTimeout(seekHoldTimer.current);
			island.keepOpen(false, "seek");
		},
		[island],
	);

	const validDuration = duration && duration > 0 ? duration : 0;
	const displayRatio = dragRatio ?? seekHoldRatio;
	const progress =
		displayRatio !== null ? displayRatio : validDuration > 0 ? Math.min(1, Math.max(0, position / validDuration)) : 0;

	const calcRatio = (clientX: number) => {
		if (!trackRef.current) return 0;
		const rect = trackRef.current.getBoundingClientRect();
		if (rect.width <= 0) return 0;
		return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
	};

	const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (!canSeek || !validDuration || !trackRef.current) return;
		e.stopPropagation();
		e.currentTarget.setPointerCapture(e.pointerId);
		setDragging(true);
		island.keepOpen(true, "seek");
		const ratio = calcRatio(e.clientX);
		setDragRatio(ratio);
		setHoverRatio(ratio);
	};

	const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
		if (!canSeek || !validDuration || !trackRef.current) return;
		const ratio = calcRatio(e.clientX);
		setHoverRatio(ratio);
		if (dragging) {
			setDragRatio(ratio);
		}
	};

	const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
		if (!dragging) return;
		if (canSeek && validDuration && trackRef.current) {
			const ratio = calcRatio(e.clientX);
			musicAction("seek", Math.round(ratio * validDuration));
			setSeekHoldRatio(ratio);
			window.clearTimeout(seekHoldTimer.current);
			seekHoldTimer.current = window.setTimeout(() => setSeekHoldRatio(null), 900);
		}
		setDragging(false);
		setDragRatio(null);
		island.keepOpen(false, "seek");
	};

	const handleLostPointerCapture = () => {
		if (dragging) {
			setDragging(false);
			setDragRatio(null);
			island.keepOpen(false, "seek");
		}
	};

	const fill = accentGradient || theme.progressFill;
	const active = hovering || dragging;
	const currentSeconds = displayRatio !== null && validDuration ? Math.round(displayRatio * validDuration) : position;
	const previewRatio = dragRatio ?? hoverRatio;
	const previewTime = previewRatio !== null && validDuration ? Math.round(previewRatio * validDuration) : null;

	return (
		<div
			className="notch-music-player__timeline group/progress flex items-center gap-2 py-0.5 select-none"
			data-no-drag
			onMouseEnter={() => canSeek && setHovering(true)}
			onMouseLeave={() => {
				setHovering(false);
				setHoverRatio(null);
			}}
		>
			{/* Elapsed Time */}
			<span className="min-w-9 shrink-0 text-[11px] font-mono font-medium tabular-nums select-none text-text-dim/90 transition-colors duration-200 group-hover/progress:text-text">
				{formatTime(currentSeconds)}
			</span>

			{/* Progress Track */}
			<div
				ref={trackRef}
				className={cn(
					"relative flex h-4 flex-1 items-center touch-none select-none",
					canSeek ? "cursor-pointer" : "cursor-default",
				)}
				onPointerDown={handlePointerDown}
				onPointerMove={handlePointerMove}
				onPointerUp={handlePointerUp}
				onLostPointerCapture={handleLostPointerCapture}
			>
				{/* Floating Scrub Preview Tooltip */}
				{canSeek && active && previewRatio !== null && previewTime !== null && (
					<div
						className="pointer-events-none absolute -top-5.5 -translate-x-1/2 rounded-md bg-island/95 border border-hairline px-1.5 py-0.5 text-[10px] font-mono font-semibold text-text shadow-md backdrop-blur-md tabular-nums"
						style={{ left: `${Math.min(96, Math.max(4, previewRatio * 100))}%` }}
					>
						{formatTime(previewTime)}
					</div>
				)}

				{/* Visual Bar */}
				<div
					className={cn(
						"relative w-full overflow-hidden rounded-full transition-[height] duration-150",
						active && canSeek ? "h-2" : "h-1.25",
					)}
					style={{
						backgroundColor: theme.progressTrack || "rgba(255, 255, 255, 0.14)",
						boxShadow:
							theme.mode === "light"
								? "inset 0 1px 2px 0 rgba(0, 0, 0, 0.08)"
								: "inset 0 1px 1px 0 rgba(0, 0, 0, 0.35)",
					}}
				>
					{/* Hover Ghost Preview Fill */}
					{canSeek && hovering && !dragging && hoverRatio !== null && hoverRatio > progress && (
						<div
							className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-white/20"
							style={{ width: `${hoverRatio * 100}%` }}
						/>
					)}

					{/* Active Progress Fill */}
					<div
						className={cn(
							"absolute inset-y-0 left-0 rounded-full shadow-[0_0_10px_var(--accent,rgba(255,255,255,0.45))]",
							!dragging && "transition-[width] duration-150 ease-linear",
						)}
						style={{
							width: `${progress * 100}%`,
							background: fill,
						}}
					/>
				</div>

				{/* Glowing Playhead Thumb */}
				{canSeek && (
					<motion.div
						className="pointer-events-none absolute top-1/2 -translate-y-1/2 size-3 rounded-full bg-white shadow-[0_0_10px_rgba(255,255,255,0.95),0_1px_4px_rgba(0,0,0,0.65)]"
						style={{ left: `calc(${progress * 100}% - 6px)` }}
						initial={false}
						animate={{
							opacity: active ? 1 : 0,
							scale: dragging ? 1.15 : active ? 1 : 0.5,
						}}
						transition={{ duration: 0.14 }}
					/>
				)}
			</div>

			{/* Remaining / Total Duration (click to toggle) */}
			<button
				type="button"
				className="min-w-10 shrink-0 text-right text-[11px] font-mono font-medium tabular-nums select-none text-text-dim/90 transition-colors duration-200 hover:text-text cursor-pointer"
				title={showTotal ? "Show remaining time" : "Show total duration"}
				onClick={(e) => {
					e.stopPropagation();
					setShowTotal((v) => !v);
				}}
			>
				{validDuration
					? showTotal
						? formatTime(validDuration)
						: `-${formatTime(Math.max(0, validDuration - currentSeconds))}`
					: "--:--"}
			</button>
		</div>
	);
}
