import { type CSSProperties, createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import { useAppearance } from "../../../core/appearance";
import { readSetting, useSettings } from "../../../core/settings";
import { resolveMaterial } from "../materials/material.resolver";
import type { ComputedMaterialProperties, GlassMaterialId } from "../materials/material.types";
import "../music-player.css";
import { musicSettings } from "../settings";
import { type ArtworkAtmosphereTokens, resolveArtworkAtmosphere } from "../visuals/ArtworkAtmosphereEngine";
import { resolveMusicAppearance } from "./theme.resolver";
import type { MusicThemeId, MusicThemeTokens } from "./theme.types";

interface MusicThemeContextValue {
	tokens: MusicThemeTokens;
	atmosphere: ArtworkAtmosphereTokens;
	cssVars: CSSProperties;
	material: ComputedMaterialProperties;
	materialId: GlassMaterialId;
}

const MusicThemeContext = createContext<MusicThemeContextValue | null>(null);

export function MusicThemeProvider({
	children,
	providerBrandColor = "#1ed760",
	providerGlowColor = "rgba(30, 215, 96, 0.45)",
	artworkVibrant,
	artworkMuted,
	artworkSecondary,
	artworkComplementary,
	artworkBackgroundCompatible,
	isPlaying = true,
}: {
	children: ReactNode;
	providerBrandColor?: string;
	providerGlowColor?: string;
	artworkVibrant?: string;
	artworkMuted?: string;
	artworkSecondary?: string;
	artworkComplementary?: string;
	artworkBackgroundCompatible?: string;
	isPlaying?: boolean;
}) {
	const look = useAppearance();
	const settings = useSettings();
	const themeSetting = readSetting(settings, musicSettings.theme);
	const isLight = look.theme === "light" || look.theme === "glass-light";

	const effectiveThemeId =
		(themeSetting && themeSetting !== "auto" ? (themeSetting as MusicThemeId) : null) ||
		(look.theme as MusicThemeId) ||
		(isLight ? "light" : "dark");

	const materialId = (readSetting(settings, musicSettings.material) as GlassMaterialId) || "liquid";

	const [systemIsDark, setSystemIsDark] = useState(() => {
		if (typeof window === "undefined" || !window.matchMedia) return true;
		return window.matchMedia("(prefers-color-scheme: dark)").matches;
	});

	useEffect(() => {
		if (typeof window === "undefined" || !window.matchMedia) return;
		const mql = window.matchMedia("(prefers-color-scheme: dark)");
		const handler = (e: MediaQueryListEvent) => setSystemIsDark(e.matches);
		mql.addEventListener("change", handler);
		return () => mql.removeEventListener("change", handler);
	}, []);

	const tokens = useMemo(
		() =>
			resolveMusicAppearance({
				themeId: effectiveThemeId,
				systemIsDark: isLight ? false : systemIsDark,
				providerBrandColor,
				providerGlowColor,
				artworkVibrant,
				artworkMuted,
				artworkSecondary,
				artworkComplementary,
				artworkBackgroundCompatible,
				isPlaying,
			}),
		[
			effectiveThemeId,
			isLight,
			systemIsDark,
			providerBrandColor,
			providerGlowColor,
			artworkVibrant,
			artworkMuted,
			artworkSecondary,
			artworkComplementary,
			artworkBackgroundCompatible,
			isPlaying,
		],
	);

	const material = useMemo(
		() =>
			resolveMaterial(
				materialId,
				tokens,
				artworkVibrant
					? {
							dominant: artworkVibrant,
							vibrant: artworkVibrant,
							muted: artworkMuted ?? artworkVibrant,
							secondary: artworkSecondary ?? artworkMuted ?? artworkVibrant,
							complementary: artworkComplementary ?? artworkVibrant,
							backgroundCompatible:
								artworkBackgroundCompatible ?? `color-mix(in srgb, ${artworkVibrant} 10%, transparent)`,
							glow: providerGlowColor,
							luminance: 0.5,
							saturation: 0.5,
							isDark: systemIsDark,
							isLight: !systemIsDark,
							isMonochrome: false,
						}
					: null,
			),
		[
			materialId,
			tokens,
			artworkVibrant,
			artworkMuted,
			artworkSecondary,
			artworkComplementary,
			artworkBackgroundCompatible,
			providerGlowColor,
			systemIsDark,
		],
	);

	const atmosphere = useMemo(
		() =>
			resolveArtworkAtmosphere(tokens, materialId, {
				dominant: artworkVibrant ?? tokens.accentPrimary,
				vibrant: artworkVibrant ?? tokens.accentPrimary,
				muted: artworkMuted ?? tokens.accentPrimary,
				secondary: artworkSecondary ?? artworkMuted ?? tokens.accentPrimary,
				complementary: artworkComplementary ?? tokens.accentPrimary,
				backgroundCompatible:
					artworkBackgroundCompatible ?? `color-mix(in srgb, ${tokens.accentPrimary} 10%, transparent)`,
				glow: providerGlowColor,
				luminance: 0.5,
				saturation: 0.5,
				isDark: systemIsDark,
				isLight: !systemIsDark,
				isMonochrome: false,
			}),
		[
			tokens,
			materialId,
			artworkVibrant,
			artworkMuted,
			artworkSecondary,
			artworkComplementary,
			artworkBackgroundCompatible,
			providerGlowColor,
			systemIsDark,
		],
	);

	const cssVars = useMemo<CSSProperties>(
		() =>
			({
				"--music-bg": tokens.background,
				"--music-surface": tokens.surface,
				"--music-surface-elevated": tokens.surfaceElevated,
				"--music-text-primary": tokens.textPrimary,
				"--music-text-secondary": tokens.textSecondary,
				"--music-text-muted": tokens.textMuted,
				"--music-border": tokens.border,
				"--music-border-highlight": tokens.borderHighlight,
				"--music-specular": tokens.rimSpecular,
				"--music-sheen": tokens.sheenGradient,
				"--music-accent": tokens.accentPrimary,
				"--music-accent-secondary": tokens.accentSecondary,
				"--music-ambient-glow": atmosphere.primaryBloom,
				"--music-ambient-glow-secondary": atmosphere.secondaryBloom,
				"--music-surface-wash": atmosphere.surfaceWash,
				"--music-edge-accent": atmosphere.edgeAccent,
				"--music-fluid-mesh": atmosphere.fluidMeshBackground,
				"--music-primary-color": atmosphere.primaryColor,
				"--music-secondary-color": atmosphere.secondaryColor,
				"--music-control-surface": tokens.controlSurface,
				"--music-control-hover": tokens.controlHover,
				"--music-control-active": tokens.controlActive,
				"--music-control-icon": tokens.controlIcon,
				"--music-control-icon-muted": tokens.controlIconMuted,
				"--music-progress-track": tokens.progressTrack,
				"--music-progress-fill": tokens.progressFill,
				"--music-tooltip-bg": tokens.tooltipBackground,
				"--music-tooltip-text": tokens.tooltipText,
				"--music-card-shadow": tokens.cardShadow,
				"--music-artwork-shadow": tokens.artworkShadow,
			}) as CSSProperties,
		[tokens, atmosphere],
	);

	const value = useMemo(
		() => ({ tokens, atmosphere, cssVars, material, materialId }),
		[tokens, atmosphere, cssVars, material, materialId],
	);

	return (
		<MusicThemeContext.Provider value={value}>
			<div className="contents transition-colors duration-300 ease-out" style={cssVars}>
				{children}
			</div>
		</MusicThemeContext.Provider>
	);
}

export function useMusicTheme(): MusicThemeTokens {
	const ctx = useContext(MusicThemeContext);
	if (!ctx) {
		return resolveMusicAppearance({
			themeId: "glass-dark",
			systemIsDark: true,
			providerBrandColor: "#1ed760",
			providerGlowColor: "rgba(30, 215, 96, 0.45)",
			isPlaying: true,
		});
	}
	return ctx.tokens;
}

export function useMusicMaterial(): ComputedMaterialProperties {
	const ctx = useContext(MusicThemeContext);
	if (!ctx) {
		const fallbackTokens = resolveMusicAppearance({
			themeId: "glass-dark",
			systemIsDark: true,
			providerBrandColor: "#1ed760",
			providerGlowColor: "rgba(30, 215, 96, 0.45)",
			isPlaying: true,
		});
		return resolveMaterial("liquid", fallbackTokens);
	}
	return ctx.material;
}

export function useMusicAtmosphere(): ArtworkAtmosphereTokens {
	const ctx = useContext(MusicThemeContext);
	if (!ctx) {
		const fallbackTokens = resolveMusicAppearance({
			themeId: "glass-dark",
			systemIsDark: true,
			providerBrandColor: "#1ed760",
			providerGlowColor: "rgba(30, 215, 96, 0.45)",
			isPlaying: true,
		});
		return resolveArtworkAtmosphere(fallbackTokens, "liquid", {
			dominant: "#1ed760",
			vibrant: "#1ed760",
			muted: "#1ed760",
			secondary: "#1ed760",
			complementary: "#1ed760",
			backgroundCompatible: "rgba(30, 215, 96, 0.12)",
			glow: "rgba(30, 215, 96, 0.45)",
			luminance: 0.5,
			saturation: 0.5,
			isDark: false,
			isLight: false,
			isMonochrome: false,
		});
	}
	return ctx.atmosphere;
}
