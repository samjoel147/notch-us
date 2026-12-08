import { MusicIcon, PauseIcon, PlayIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { Marquee } from "../../../components/Marquee";
import { useT } from "../../../core/i18n";
import { normalizeMediaSession } from "../core/MediaSessionNormalizer";
import {
	getSessionGraceRemainingMs,
	resolveMusicStateForSession,
	selectActiveSession,
} from "../core/SessionPriorityEngine";
import { formatTime, type MusicState, musicAction, useLivePosition } from "../hooks/useMusic";
import { usePipOpen } from "../hooks/usePip";
import { getProviderDefinition } from "../providers/registry";
import { MusicThemeProvider, useMusicTheme } from "../themes/theme.provider";
import { type ArtworkPalette, extractArtworkPalette } from "../visuals/ArtworkPaletteEngine";
import { Artwork } from "./Artwork";
import { MusicVisualizer } from "./MusicVisualizer";

function useResolvedCompactMusic(music: MusicState) {
	const position = useLivePosition(music);
	const pinned = usePipOpen();
	const [, forceGraceTick] = useState(0);
	const normalized = normalizeMediaSession(music, position);
	const session = selectActiveSession(normalized, pinned);
	const graceMs = getSessionGraceRemainingMs(normalized, pinned);

	useEffect(() => {
		if (graceMs <= 0) return;
		const timer = window.setTimeout(() => forceGraceTick((n) => n + 1), graceMs + 50);
		return () => window.clearTimeout(timer);
	}, [graceMs]);

	const resolvedMusic = session ? resolveMusicStateForSession(music, session) : music;
	const provider = getProviderDefinition(session?.source.providerId ?? "generic");
	return { resolvedMusic, session, provider, position: session?.playback.position ?? position };
}

/** Left slot of the compact Notch Pop capsule: artwork + provider badge + title over artist. */
export function MusicCompactLeft({ music }: { music: MusicState }) {
	const { resolvedMusic, session, provider } = useResolvedCompactMusic(music);

	const [palette, setPalette] = useState<ArtworkPalette | null>(null);

	useEffect(() => {
		let cancelled = false;
		extractArtworkPalette(session?.metadata.artwork ?? resolvedMusic.thumbnail, provider.brandColor).then((p) => {
			if (!cancelled) setPalette(p);
		});
		return () => {
			cancelled = true;
		};
	}, [session?.metadata.artwork, resolvedMusic.thumbnail, provider.brandColor]);

	return (
		<MusicThemeProvider
			providerBrandColor={provider.brandColor}
			providerGlowColor={provider.glowColor}
			artworkVibrant={palette?.vibrant}
			artworkMuted={palette?.muted}
			artworkSecondary={palette?.secondary}
			artworkComplementary={palette?.complementary}
			artworkBackgroundCompatible={palette?.backgroundCompatible}
			isPlaying={resolvedMusic.playing}
		>
			<CompactLeftContent music={resolvedMusic} session={session} provider={provider} />
		</MusicThemeProvider>
	);
}

function CompactLeftContent({
	music,
	session,
	provider,
}: {
	music: MusicState;
	session: ReturnType<typeof normalizeMediaSession>;
	provider: ReturnType<typeof getProviderDefinition>;
}) {
	const t = useT();
	const theme = useMusicTheme();

	return (
		<div className="relative flex items-center gap-2.5 min-w-0 transition-colors duration-200">
			{/* Track-change shimmer sweep */}
			<motion.div
				key={`shimmer:${music.title}|${music.artist}`}
				className="pointer-events-none absolute -inset-x-3 -inset-y-1 -z-10 rounded-full"
				style={{
					background: `linear-gradient(90deg, transparent 0%, ${provider.brandColor}35 50%, transparent 100%)`,
				}}
				initial={{ x: "-60%", opacity: 0.9 }}
				animate={{ x: "110%", opacity: 0 }}
				transition={{ duration: 0.9, ease: "easeOut" }}
				aria-hidden="true"
			/>
			{/* Mini Fluid Splash Echo */}
			<div
				className="pointer-events-none absolute -inset-1.5 -z-10 rounded-full opacity-35 transition-all duration-700"
				style={{
					background: "var(--music-fluid-mesh, var(--music-surface-wash))",
					filter: "blur(6px)",
				}}
				aria-hidden="true"
			/>
			<button
				type="button"
				data-no-drag
				className="group/compactart relative flex-none cursor-pointer rounded-[9px]"
				title={t(music.playing ? "music.controls.pause" : "music.controls.play")}
				onClick={(e) => {
					e.stopPropagation();
					musicAction("toggle");
				}}
			>
				<Artwork
					src={session?.metadata.artwork ?? music.thumbnail}
					size={28}
					radius={9}
					trackKey={session?.metadata.title ?? music.title}
					glow={provider.brandColor}
					playing={music.playing}
				/>
				<span className="pointer-events-none absolute inset-0 grid place-items-center rounded-[9px] bg-black/55 text-white opacity-0 transition-opacity duration-150 group-hover/compactart:opacity-100">
					{music.playing ? <PauseIcon size={12} fill="currentColor" /> : <PlayIcon size={12} fill="currentColor" />}
				</span>
				<span
					className="pointer-events-none absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border shadow-xs"
					style={{
						backgroundColor: provider.brandColor,
						borderColor: theme.mode === "light" ? "#ffffff" : "#000000",
					}}
					title={provider.displayName}
				/>
			</button>

			<AnimatePresence mode="popLayout" initial={false}>
				<motion.div
					key={`${music.title}|${music.artist}`}
					className="flex max-w-48 min-w-0 flex-col leading-tight"
					initial={{ opacity: 0, y: 5, filter: "blur(3px)" }}
					animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
					exit={{ opacity: 0, y: -5, filter: "blur(3px)" }}
					transition={{ duration: 0.2 }}
				>
					<Marquee
						text={session?.metadata.title ?? music.title}
						className="text-[13px] font-semibold tracking-tight text-text transition-colors duration-200"
					/>
					{(session?.metadata.artist || music.artist) && (
						<Marquee
							text={session?.metadata.artist ?? music.artist}
							className="text-[11px] font-medium text-text-dim transition-colors duration-200"
						/>
					)}
				</motion.div>
			</AnimatePresence>
		</div>
	);
}

/** Right slot: live playback position + provider-tinted visualizer. */
export function MusicCompactRight({
	music,
	accent,
	showVisualizer,
}: {
	music: MusicState;
	accent: string;
	showVisualizer: boolean;
}) {
	const { resolvedMusic, provider, position } = useResolvedCompactMusic(music);

	return (
		<MusicThemeProvider
			providerBrandColor={provider.brandColor}
			providerGlowColor={provider.glowColor}
			isPlaying={resolvedMusic.playing}
		>
			<CompactRightContent
				music={resolvedMusic}
				position={position}
				provider={provider}
				accent={accent}
				showVisualizer={showVisualizer}
			/>
		</MusicThemeProvider>
	);
}

function CompactRightContent({
	music,
	position,
	provider,
	accent,
	showVisualizer,
}: {
	music: MusicState;
	position: number;
	provider: ReturnType<typeof getProviderDefinition>;
	accent: string;
	showVisualizer: boolean;
}) {
	const t = useT();
	const visualizerColor = provider.id !== "generic" ? provider.brandColor : accent;

	return (
		<div className="flex items-center gap-2.5 flex-none transition-colors duration-200">
			<span className="text-[11.5px] font-medium tabular-nums font-mono text-text-dim transition-colors duration-200">
				{formatTime(position)}
			</span>
			{showVisualizer && (
				<button
					type="button"
					data-no-drag
					className="flex items-center justify-center cursor-pointer rounded-md p-1 -m-1 transition-transform active:scale-90 hover:bg-white/10"
					title={t(music.playing ? "music.controls.pause" : "music.controls.play")}
					onClick={(e) => {
						e.stopPropagation();
						musicAction("toggle");
					}}
				>
					<MusicVisualizer playing={music.playing} color={visualizerColor} height={18} barWidth={3} />
				</button>
			)}
		</div>
	);
}

/** Idle State Mini Player: Sleek Obsidian notch pill when no music is actively playing */
export function MusicIdleLeft() {
	const t = useT();
	return (
		<div className="flex items-center gap-2 text-text-dim text-[12.5px] font-medium">
			<div className="size-6 rounded-full bg-white/[0.08] grid place-items-center text-text-dim shadow-xs">
				<MusicIcon size={12.5} />
			</div>
			<span>{t("music.compact.title")}</span>
		</div>
	);
}

export function MusicIdleRight() {
	const t = useT();
	return (
		<div className="flex items-center gap-1.5 text-text-faint text-[11px] font-mono">
			<span className="size-1.5 rounded-full bg-emerald-500/80 animate-pulse" />
			<span>{t("music.compact.ready")}</span>
		</div>
	);
}
