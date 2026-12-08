import { AnimatePresence, motion } from "motion/react";
import { cn } from "../../../core/cn";
import { useT } from "../../../core/i18n";
import type { LyricLine } from "../hooks/useLyrics";
import { musicAction } from "../hooks/useMusic";
import { useMusicTheme } from "../themes/theme.provider";

interface SonoraLyricsStageProps {
	lines: LyricLine[];
	plainLyrics?: string;
	activeIndex: number;
	canSeek: boolean;
	cinematic?: boolean;
}

/**
 * Floating Typography Lyrics Stage.
 * Keeps previous, active, and upcoming lines in view with palette-matched glow,
 * and allows clicking any line to seek directly to its timestamp.
 */
export function SonoraLyricsStage({
	lines,
	plainLyrics,
	activeIndex,
	canSeek,
	cinematic = false,
}: SonoraLyricsStageProps) {
	const t = useT();
	const theme = useMusicTheme();

	if (!lines.length && plainLyrics) {
		return (
			<div className="flex flex-col gap-0.5 select-none overflow-hidden" data-no-drag>
				<span className="text-[9.5px] font-semibold uppercase tracking-wider text-text-faint">
					{t("music.lyrics.plain")}
				</span>
				<div className="max-h-11 overflow-y-auto pr-1 text-[11.5px]/[1.35] font-medium text-text-dim whitespace-pre-line [scrollbar-width:none]">
					{plainLyrics}
				</div>
			</div>
		);
	}

	if (!lines.length) {
		return <div className="text-[11.5px] font-medium text-text-dim">{t("music.lyrics.unavailable")}</div>;
	}

	const isPreStart = activeIndex < 0;
	const idx = activeIndex >= 0 ? activeIndex : 0;
	const prev = !isPreStart && idx > 0 ? lines[idx - 1] : null;
	const current = !isPreStart ? (lines[idx] ?? null) : null;
	const next = isPreStart ? (lines[0] ?? null) : idx + 1 < lines.length ? lines[idx + 1] : null;
	const afterNext = isPreStart ? (lines[1] ?? null) : cinematic && idx + 2 < lines.length ? lines[idx + 2] : null;

	const seekTo = (timeMs: number) => {
		if (!canSeek) return;
		musicAction("seek", timeMs);
	};

	return (
		<div
			className={cn("flex flex-col justify-center select-none overflow-hidden", cinematic ? "gap-1.5 py-1" : "gap-0.5")}
			data-no-drag
		>
			{prev && (
				<button
					type="button"
					onClick={(e) => {
						e.stopPropagation();
						seekTo(prev.timeMs);
					}}
					className={cn(
						"truncate text-left text-[11px]/[1.25] font-medium text-text-dim/55 transition-colors hover:text-text-dim",
						canSeek && "cursor-pointer",
					)}
				>
					{prev.text}
				</button>
			)}

			<AnimatePresence mode="popLayout" initial={false}>
				{current && (
					<motion.button
						key={`${current.timeMs}:${current.text}`}
						type="button"
						onClick={(e) => {
							e.stopPropagation();
							seekTo(current.timeMs);
						}}
						initial={{ opacity: 0, y: 6, filter: "blur(3px)" }}
						animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
						exit={{ opacity: 0, y: -6, filter: "blur(3px)" }}
						transition={{ duration: 0.24, ease: [0.2, 0.9, 0.3, 1] }}
						className={cn(
							"truncate text-left font-bold tracking-tight transition-colors",
							cinematic ? "text-[14.5px]/[1.35]" : "text-[12.5px]/[1.3]",
							canSeek && "cursor-pointer",
						)}
						style={{
							color: theme.textPrimary,
							textShadow: `0 0 14px color-mix(in srgb, ${theme.accentPrimary} 40%, transparent)`,
						}}
					>
						{current.text}
					</motion.button>
				)}
			</AnimatePresence>

			{next && (
				<button
					type="button"
					onClick={(e) => {
						e.stopPropagation();
						seekTo(next.timeMs);
					}}
					className={cn(
						"truncate text-left text-[11px]/[1.25] font-medium text-text-dim/65 transition-colors hover:text-text",
						canSeek && "cursor-pointer",
					)}
				>
					{next.text}
				</button>
			)}

			{afterNext && (
				<button
					type="button"
					onClick={(e) => {
						e.stopPropagation();
						seekTo(afterNext.timeMs);
					}}
					className={cn(
						"truncate text-left text-[10.5px]/[1.25] font-medium text-text-dim/40 transition-colors hover:text-text-dim",
						canSeek && "cursor-pointer",
					)}
				>
					{afterNext.text}
				</button>
			)}
		</div>
	);
}
