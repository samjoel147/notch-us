import { Disc3Icon, MusicIcon, QuoteIcon, SparklesIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { Marquee } from "../../../components/Marquee";
import { useAppearance } from "../../../core/appearance";
import { cn } from "../../../core/cn";
import { type MessageKey, useT } from "../../../core/i18n";
import { setSetting, useSetting } from "../../../core/settings";
import { getThemeDef } from "../../../core/theme";
import { normalizeMediaSession } from "../core/MediaSessionNormalizer";
import {
	getSessionGraceRemainingMs,
	recordInteraction,
	resolveMusicStateForSession,
	selectActiveSession,
} from "../core/SessionPriorityEngine";
import { useLyrics } from "../hooks/useLyrics";
import { type MusicState, musicAction, setVolume, useLivePosition } from "../hooks/useMusic";
import { closePip, openPip, usePipOpen } from "../hooks/usePip";
import { getProviderDefinition } from "../providers/registry";
import { musicSettings } from "../settings";
import { MusicThemeProvider, useMusicAtmosphere, useMusicMaterial, useMusicTheme } from "../themes/theme.provider";
import { type ArtworkPalette, extractArtworkPalette } from "../visuals/ArtworkPaletteEngine";
import { FluidMeshCanvas } from "../visuals/FluidMeshCanvas";
import { type AmbientSceneId, useSonoraEngine } from "../visuals/SonoraEngine";
import { resolveThemeTokens } from "../visuals/ThemeTokenResolver";
import { Artwork } from "./Artwork";
import { FingerprintVisualizer } from "./FingerprintVisualizer";
import { MusicControls } from "./MusicControls";
import { MusicProgress } from "./MusicProgress";
import { SonoraLyricsStage } from "./SonoraLyricsStage";
import { VolumeSlider, VolumeSliders } from "./VolumeSliders";
import { useMirrorVideo, YouTubeMirror } from "./YouTubeMirror";

const SCENES: { id: AmbientSceneId; labelKey: MessageKey }[] = [
	{ id: "aurora", labelKey: "music.scenes.aurora" },
	{ id: "nebula", labelKey: "music.scenes.nebula" },
	{ id: "ocean", labelKey: "music.scenes.ocean" },
	{ id: "pulse", labelKey: "music.scenes.pulse" },
	{ id: "minimal", labelKey: "music.scenes.minimal" },
];

export type MusicExperienceMode = "minimal" | "immersive" | "compact";

interface MusicPanelProps {
	music: MusicState | undefined;
	accent: string;
	showVisualizer?: boolean;
	mode?: MusicExperienceMode;
}

export function MusicPanel({
	music,
	accent: fallbackAccent,
	showVisualizer = true,
	mode = "immersive",
}: MusicPanelProps) {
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

	const syncedMusic = music && session ? resolveMusicStateForSession(music, session) : music;
	const provider = getProviderDefinition(session?.source.providerId ?? "generic");

	// Asynchronously extract and harmonize artwork palette
	const [palette, setPalette] = useState<ArtworkPalette>({
		dominant: fallbackAccent,
		vibrant: fallbackAccent,
		muted: fallbackAccent,
		secondary: fallbackAccent,
		complementary: fallbackAccent,
		backgroundCompatible: `color-mix(in srgb, ${fallbackAccent} 10%, transparent)`,
		glow: `color-mix(in srgb, ${fallbackAccent} 35%, transparent)`,
		luminance: 0.5,
		saturation: 0.5,
		isDark: false,
		isLight: false,
		isMonochrome: false,
	});

	useEffect(() => {
		let cancelled = false;
		extractArtworkPalette(session?.metadata.artwork, provider.brandColor).then((p) => {
			if (!cancelled) setPalette(p);
		});
		return () => {
			cancelled = true;
		};
	}, [session?.metadata.artwork, provider.brandColor]);

	return (
		<MusicThemeProvider
			providerBrandColor={provider.brandColor}
			providerGlowColor={provider.glowColor}
			artworkVibrant={palette.vibrant}
			artworkMuted={palette.muted}
			artworkSecondary={palette.secondary}
			artworkComplementary={palette.complementary}
			artworkBackgroundCompatible={palette.backgroundCompatible}
			isPlaying={session?.playback.status === "playing"}
		>
			<MusicPanelContent
				music={syncedMusic}
				session={session}
				palette={palette}
				provider={provider}
				showVisualizer={showVisualizer}
				mode={mode}
			/>
		</MusicThemeProvider>
	);
}

function MusicPanelContent({
	music,
	session,
	palette,
	provider,
	showVisualizer,
	mode,
}: {
	music: MusicState | undefined;
	session: ReturnType<typeof selectActiveSession>;
	palette: ArtworkPalette;
	provider: ReturnType<typeof getProviderDefinition>;
	showVisualizer: boolean;
	mode: MusicExperienceMode;
}) {
	const theme = useMusicTheme();
	const material = useMusicMaterial();
	const atmosphere = useMusicAtmosphere();
	const look = useAppearance();
	const t = useT();
	const pinned = usePipOpen();
	const videoEnabled = useSetting(musicSettings.video);
	const themeSetting = useSetting(musicSettings.theme);
	const glowSetting = useSetting(musicSettings.glowIntensity) || "vibrant";
	const ambientScene = (useSetting(musicSettings.ambientScene) || "aurora") as AmbientSceneId;
	const mirror = useMirrorVideo(music?.youtubeId);
	const video = videoEnabled && !pinned ? mirror : null;
	const [showLyrics, setShowLyrics] = useState(false);
	const [vinylMode, setVinylMode] = useState(false);
	const rootRef = useRef<HTMLDivElement>(null);
	const isPlaying = session?.playback.status === "playing";
	const { subscribeFrame } = useSonoraEngine(Boolean(isPlaying), rootRef);
	const { activeIndex, lines, plainLyrics, hasLyrics } = useLyrics(music, session?.playback.position ?? 0);

	const resolvedAutoTokens = resolveThemeTokens(getThemeDef(look.theme, theme.mode !== "light"), palette, provider);
	const effectiveAccent = themeSetting === "auto" ? resolvedAutoTokens.accent : theme.accentPrimary;
	const effectiveSurface = themeSetting === "auto" ? resolvedAutoTokens.surface : theme.surface;

	const markInteracted = () => {
		if (session) recordInteraction(session.sessionId);
	};

	const glowOpacity =
		glowSetting === "off"
			? 0
			: glowSetting === "subtle"
				? theme.mode === "light"
					? 0.1
					: 0.2
				: glowSetting === "immersive"
					? theme.mode === "light"
						? 0.3
						: 0.65
					: theme.mode === "light"
						? 0.18
						: 0.4;

	// Empty state when nothing is playing
	if (!music?.available || !session) {
		const activeApps = music?.apps ?? [];
		return (
			<div
				className="notch-music-player"
				style={
					{
						"--music-bg": material.style.backgroundColor ?? theme.background,
						"--music-surface": effectiveSurface,
						"--music-border": material.style.borderColor ?? theme.border,
						"--music-card-shadow": [material.style.boxShadow, theme.cardShadow].filter(Boolean).join(", "),
					} as React.CSSProperties
				}
			>
				<div
					className={cn(
						"notch-music-player__container flex-col justify-between py-1.5",
						material.className,
						theme.blur,
					)}
					style={{ backgroundImage: material.style.backgroundImage }}
				>
					<div className="flex items-center justify-between w-full">
						<div
							className="flex items-center gap-2.5 text-[13.5px] font-semibold transition-colors duration-200"
							style={{ color: theme.textMuted }}
						>
							<div className="grid size-7 place-items-center rounded-full bg-card text-text-dim">
								<MusicIcon size={16} />
							</div>
							<span>{t("music.nothingPlaying")}</span>
						</div>
						{music && (
							<div data-no-drag>
								<VolumeSliders music={music} />
							</div>
						)}
					</div>

					{activeApps.length > 0 ? (
						<div
							className="flex flex-col gap-1.5 border-t w-full pt-2 transition-colors duration-200"
							style={{ borderColor: "var(--hairline)" }}
							data-no-drag
						>
							<span className="text-[11px] font-medium tracking-tight" style={{ color: theme.textMuted }}>
								{t("music.mixer")}
							</span>
							<div className="flex max-h-16 flex-wrap items-center gap-2 overflow-y-auto">
								{activeApps.map((app) => (
									<VolumeSlider
										key={app.pid}
										name={app.name}
										volume={{ level: app.level, muted: app.muted }}
										icon={
											app.icon ? (
												<img src={app.icon} alt="" draggable={false} className="size-3.5" />
											) : (
												<MusicIcon size={12} />
											)
										}
										onChange={(change) => setVolume({ target: "pid", pid: app.pid, ...change }).catch(() => {})}
									/>
								))}
							</div>
						</div>
					) : (
						<div className="text-[11.5px] pb-1 w-full text-center" style={{ color: theme.textMuted }}>
							{t("music.noAudioApps")}
						</div>
					)}
				</div>
			</div>
		);
	}

	const openPlayer = (e?: MouseEvent) => {
		e?.stopPropagation();
		markInteracted();
		musicAction("focus");
	};

	const subtitle =
		[session.metadata.artist, session.metadata.album].filter(Boolean).join(" • ") ||
		session.source.applicationName ||
		"";

	return (
		<div
			ref={rootRef}
			className="notch-music-player"
			style={
				{
					"--accent": effectiveAccent,
					"--play-glow": `${effectiveAccent}60`,
					"--artwork-glow": effectiveAccent,
					"--player-text": theme.textPrimary,
					"--player-text-dim": theme.textSecondary,
					"--player-text-muted": theme.textMuted,
					"--player-border": material.style.borderColor ?? theme.border,
					"--player-card": theme.controlSurface,
					"--player-specular": theme.rimSpecular,
					"--music-bg": material.style.backgroundColor ?? theme.background,
					"--music-surface": effectiveSurface,
					"--music-border": material.style.borderColor ?? theme.border,
					"--music-card-shadow": [material.style.boxShadow, theme.cardShadow].filter(Boolean).join(", "),
				} as React.CSSProperties
			}
		>
			<div className="notch-music-player__container">
				{/* ================= 4-LAYER ATMOSPHERE ENGINE COMPOSITION ================= */}
				{/* LAYER 2: Living Album Universe — Scene-Reactive Atmospheric Canvas */}
				{mode !== "minimal" && glowOpacity > 0 && (
					<FluidMeshCanvas
						primaryColor={atmosphere.primaryColor}
						secondaryColor={atmosphere.secondaryColor}
						meshBackground="var(--music-fluid-mesh)"
						opacity={glowOpacity}
						scene={ambientScene}
						subscribeFrame={subscribeFrame}
					/>
				)}

				{/* LAYER 2 Baseline: Pervasive Artwork Colour Wash across entire player surface */}
				<div
					className="notch-music-player__surface-wash pointer-events-none -z-20"
					style={{
						background: "var(--music-surface-wash)",
					}}
				/>

				{/* LAYER 3: Localized Artwork Bloom originating around artwork */}
				{mode === "immersive" && glowOpacity > 0 && (
					<div className="notch-music-player__atmosphere pointer-events-none -z-10">
						{/* Primary localized bloom focused around the thumbnail */}
						<div
							className="notch-music-player__atmosphere-glow"
							style={{
								background: "var(--music-ambient-glow)",
								opacity: glowOpacity,
							}}
						/>
						{/* Secondary atmospheric gradient spreading toward right controls */}
						<div
							className="notch-music-player__atmosphere-glow-secondary"
							style={{
								background: "var(--music-ambient-glow-secondary)",
								opacity: glowOpacity * 0.75,
							}}
						/>
					</div>
				)}

				{/* ================= REGION A: ALBUM ARTWORK (92x92px) ================= */}
				{video ? (
					<div className="group/video relative h-22 w-38 flex-none overflow-hidden rounded-[18px] bg-black shadow-lg">
						<YouTubeMirror
							videoId={video}
							positionMs={session.playback.position}
							playing={session.playback.status === "playing"}
							live={!session.playback.duration}
						/>
						<button
							type="button"
							className="absolute top-1.5 right-1.5 rounded-[9px] bg-black/65 px-2 py-0.5 text-[11px] font-semibold text-white opacity-0 transition-[opacity,background] duration-200 group-hover/video:opacity-100 hover:bg-[rgba(28,28,30,0.92)]"
							onClick={(e) => {
								e.stopPropagation();
								openPip();
							}}
						>
							{t("music.pin")}
						</button>
					</div>
				) : (
					<button
						type="button"
						className="notch-music-player__artwork-container group/thumb text-left transition-transform duration-200 hover:scale-[1.02] active:scale-[0.98]"
						title={session.source.applicationName}
						onClick={openPlayer}
					>
						<Artwork
							src={session.metadata.artwork}
							size={92}
							radius={16}
							trackKey={`${session.metadata.title}|${session.metadata.artist}`}
							glow={theme.accentPrimary}
							vinyl={vinylMode}
							playing={isPlaying}
							reactive={ambientScene !== "minimal"}
						/>

						{pinned && (
							<span
								className="absolute inset-x-1 bottom-1 cursor-pointer rounded-[9px] bg-black/75 px-1.5 py-0.5 text-center text-[10px] font-semibold text-white shadow-md backdrop-blur-md transition-all duration-200 hover:bg-black/90"
								title={t("music.unpin")}
								onClick={(e) => {
									e.stopPropagation();
									closePip();
								}}
							>
								{t("music.pinned")}
							</span>
						)}
					</button>
				)}

				{/* ================= REGIONS B & C: INFO & CONTROLS ================= */}
				<div className="notch-music-player__content">
					{/* Row 1: Track Details + Service Badge + Visualizer */}
					<div className="notch-music-player__header">
						{/* Track Title, Artist & Interactive Lyrics Stage */}
						<div className="notch-music-player__metadata">
							{showLyrics && hasLyrics ? (
								<SonoraLyricsStage
									lines={lines}
									plainLyrics={plainLyrics}
									activeIndex={activeIndex}
									canSeek={session.capabilities.canSeek}
									cinematic={mode === "immersive"}
								/>
							) : (
								<AnimatePresence mode="popLayout" initial={false}>
									<motion.div
										key={`${session.metadata.title}|${session.metadata.artist}`}
										initial={{ opacity: 0, y: 6, filter: "blur(4px)" }}
										animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
										exit={{ opacity: 0, y: -6, filter: "blur(4px)" }}
										transition={{ duration: 0.28, ease: [0.2, 0.9, 0.3, 1] }}
										className="min-w-0"
									>
										<button
											type="button"
											className="relative block w-full min-w-0 text-left transition-opacity duration-200 hover:opacity-85"
											title={session.source.applicationName}
											onClick={openPlayer}
										>
											<Marquee
												text={session.metadata.title}
												className="text-[17px]/[1.3] font-[650] tracking-[-0.018em] text-text transition-colors duration-200"
											/>
										</button>
										{subtitle ? (
											<Marquee
												text={subtitle}
												className="text-[12.5px]/[1.25] font-medium text-text-dim transition-colors duration-200 mt-0.5"
											/>
										) : null}
									</motion.div>
								</AnimatePresence>
							)}
						</div>

						{/* Service Indicator Badge, Fingerprint & Scene Controls */}
						<div className="flex flex-none items-center gap-1.5">
							{hasLyrics && (
								<button
									type="button"
									className={cn(
										"grid size-6.5 place-items-center rounded-full text-text-dim hover:text-text hover:bg-card active:scale-95 transition-all cursor-pointer",
										showLyrics && "text-accent bg-accent/15",
									)}
									title={t("music.lyrics.toggle")}
									onClick={() => {
										markInteracted();
										setShowLyrics((v) => !v);
									}}
								>
									<QuoteIcon size={12} />
								</button>
							)}

							{!video && (
								<button
									type="button"
									className={cn(
										"grid size-6.5 place-items-center rounded-full text-text-dim hover:text-text hover:bg-card active:scale-95 transition-all cursor-pointer",
										vinylMode && "text-accent bg-accent/15",
									)}
									title={t("music.title")}
									onClick={() => {
										markInteracted();
										setVinylMode((v) => !v);
									}}
								>
									<Disc3Icon size={12} />
								</button>
							)}

							{mode !== "minimal" && (
								<button
									type="button"
									className="grid size-6.5 place-items-center rounded-full bg-card/80 border border-hairline text-accent hover:border-accent/50 active:scale-95 transition-all cursor-pointer"
									title={`${t("music.ambientScene.label")}: ${t(SCENES.find((s) => s.id === ambientScene)?.labelKey ?? "music.scenes.aurora")}`}
									onClick={() => {
										markInteracted();
										const idx = SCENES.findIndex((s) => s.id === ambientScene);
										const next = SCENES[(idx + 1) % SCENES.length];
										setSetting(musicSettings.ambientScene, next.id);
									}}
								>
									<SparklesIcon size={11} />
								</button>
							)}

							{showVisualizer && (
								<FingerprintVisualizer
									primaryColor={atmosphere.primaryColor}
									secondaryColor={atmosphere.secondaryColor}
									subscribeFrame={subscribeFrame}
									width={36}
									height={16}
									className="flex-none"
								/>
							)}

							<button
								type="button"
								onClick={openPlayer}
								className="notch-music-player__badge border shadow-xs"
								style={{
									backgroundColor: provider.badgeBg,
									color: provider.badgeText,
									borderColor: provider.badgeBorder,
								}}
								title={session.source.applicationName || provider.displayName}
							>
								{session.appIcon ? (
									<img src={session.appIcon} alt="" draggable={false} className="size-3.5" />
								) : (
									provider.renderIcon({ size: 12 })
								)}
								<span className="truncate max-w-20 font-medium">{provider.displayName}</span>
							</button>
						</div>
					</div>

					{/* Row 2: Progress Timeline with Centered Timestamps */}
					<div className="w-full">
						<MusicProgress
							position={session.playback.position}
							duration={session.playback.duration}
							canSeek={session.capabilities.canSeek}
							accentGradient={theme.progressFill}
						/>
					</div>

					{/* Row 3: Playback Controls on Left, Volume Controls on Right */}
					<div className="notch-music-player__footer">
						{/* Playback Controls (Previous, Play/Pause, Next share exact centerline) */}
						<div className="flex items-center shrink-0 flex-none h-full">
							<MusicControls
								playing={session.playback.status === "playing"}
								capabilities={session.capabilities}
								accentColor={theme.accentPrimary}
							/>
						</div>

						{/* Volume Control Group (isolated from window dragging) */}
						<div className="flex min-w-0 flex-1 justify-end gap-1.5 items-center shrink-0 h-full" data-no-drag>
							<VolumeSliders music={music} onInteract={markInteracted} />
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
