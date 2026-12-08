import { PencilIcon } from "lucide-react";
import { motion } from "motion/react";
import { glowStyle, RimRing } from "../../components/island/Rim";
import { Block, Card, card, Desc, Row } from "../../components/ui/card";
import { Segmented } from "../../components/ui/form";
import {
	BORDER_PRESETS,
	borderColors,
	glassLevel,
	PALETTE,
	rimBackground,
	swatchBackground,
	THICKNESSES,
} from "../../core/appearance";
import { cn } from "../../core/cn";
import { useT } from "../../core/i18n";
import {
	appearanceSettings,
	GLASS_LEVELS,
	ISLAND_HIDDEN_KEY,
	type IslandStyle,
	readSetting,
	setSetting,
} from "../../core/settings";
import { getThemeDef, THEMES, type ThemeId } from "../../core/theme";
import { useGlassSupported } from "../../core/useGlass";
import { Title } from "../components/Heading";
import { SegmentedRow } from "../components/SegmentedRow";
import { SliderRow } from "../components/SliderRow";
import { Toggle, ToggleRow } from "../components/Toggle";

const STYLES: {
	id: IslandStyle;
	name: "appearance.style.dynamic" | "appearance.style.windows";
	desc: "appearance.style.dynamicDesc" | "appearance.style.windowsDesc";
}[] = [
	{ id: "dynamic", name: "appearance.style.dynamic", desc: "appearance.style.dynamicDesc" },
	{ id: "windows", name: "appearance.style.windows", desc: "appearance.style.windowsDesc" },
];

/** Look of the island: the visual style and, for Windows Island, its rim. */
export function AppearancePage({ values }: { values: Record<string, unknown> }) {
	const t = useT();
	const glassSupported = useGlassSupported();
	const theme = (readSetting(values, appearanceSettings.theme) as ThemeId) || "dark";
	const style = readSetting(values, appearanceSettings.style);
	const border = readSetting(values, appearanceSettings.border);
	const custom = readSetting(values, appearanceSettings.customColors);
	const thickness = readSetting(values, appearanceSettings.thickness);
	const animate = readSetting(values, appearanceSettings.animate);
	const glow = readSetting(values, appearanceSettings.glow);
	const idleClock = readSetting(values, appearanceSettings.idleClock);
	const glassPref = glassLevel(readSetting(values, appearanceSettings.glass));
	const isGlassTheme = theme === "glass-dark" || theme === "glass-light";
	const effectiveGlass = isGlassTheme ? "strong" : glassPref;
	const rawScale = Number(readSetting(values, appearanceSettings.scale));
	const scale = Number.isFinite(rawScale) ? Math.min(1.15, Math.max(0.85, rawScale / 100)) : 1;
	const rim = borderColors(border, custom);
	const windows = style === "windows";
	const hidden = values[ISLAND_HIDDEN_KEY] === true;
	const themeDef = getThemeDef(theme);
	const previewGlow = windows
		? glowStyle({
				style,
				theme,
				tabsPosition: readSetting(values, appearanceSettings.tabsPosition),
				rim,
				thickness,
				animate,
				glow,
				glass: effectiveGlass,
				idleClock,
				scale,
			})
		: undefined;
	const glassBlur =
		effectiveGlass === "strong"
			? "backdrop-blur-xl"
			: effectiveGlass === "moderate"
				? "backdrop-blur-md"
				: effectiveGlass === "subtle"
					? "backdrop-blur-xs"
					: "";
	const previewBg =
		effectiveGlass !== "off" && !isGlassTheme
			? themeDef.isLight
				? "rgb(255 255 255 / 0.72)"
				: "rgb(0 0 0 / 0.55)"
			: themeDef.isLight
				? (themeDef.glassTint ?? "#ffffff")
				: "var(--island)";
	const previewTextColor = themeDef.isLight ? "#18181b" : "#f5f5f7";
	const previewDimColor = themeDef.isLight ? "rgba(24, 24, 27, 0.65)" : "rgba(245, 245, 247, 0.7)";

	return (
		<>
			<Title>{t("appearance.title")}</Title>

			{/* Real-time Interactive Island Stage Preview */}
			<Card>
				<div className="relative flex flex-col items-center justify-center overflow-hidden rounded-2xl bg-[radial-gradient(ellipse_at_25%_30%,rgba(99,102,241,0.34),transparent_55%),radial-gradient(ellipse_at_75%_70%,rgba(56,189,248,0.26),transparent_55%),radial-gradient(120%_120%_at_50%_100%,#1a1a2e_0%,#0e0e18_60%,#08080f_100%)] p-6 border border-hairline shadow-md">
					<div className="absolute top-2.5 left-3.5 flex items-center gap-1.5 text-[11px] font-semibold text-white/75">
						<span className="size-2 rounded-full bg-ok animate-pulse" />
						<span>{t("appearance.preview.label")}</span>
					</div>

					<div className="relative mt-4 mb-1 flex items-center justify-center">
						<div
							className={cn(
								"relative flex h-10 items-center justify-between px-3.5 shadow-xl transition-all duration-300",
								glassBlur,
								style === "dynamic"
									? "w-72 rounded-b-2xl before:absolute before:top-0 before:right-full before:size-2.5 before:bg-[radial-gradient(circle_at_0_100%,transparent_70%,var(--island)_71%)] after:absolute after:top-0 after:left-full after:size-2.5 after:bg-[radial-gradient(circle_at_100%_100%,transparent_70%,var(--island)_71%)]"
									: "w-68 rounded-[18px]",
							)}
							style={{
								transform: `scale(${scale})`,
								transformOrigin: "center",
								background: previewBg,
								color: previewTextColor,
								border: "1px solid var(--hairline)",
								boxShadow: previewGlow?.boxShadow ?? "var(--island-shadow)",
							}}
						>
							{style === "windows" && rim.length > 0 && (
								<RimRing background={rimBackground(rim)} width={thickness} animate={animate} />
							)}
							<div className="flex items-center gap-2">
								<span className="size-2.5 rounded-full" style={{ backgroundColor: "var(--accent)" }} />
								{(!windows || idleClock) && (
									<span className="text-[12px] font-bold" style={{ color: previewTextColor }}>
										9:41
									</span>
								)}
							</div>
							<div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: previewDimColor }}>
								<span>{t("appearance.preview.active")}</span>
								<span className="size-1.5 rounded-full bg-ok" />
							</div>
						</div>
					</div>
					<div className="mt-3 text-[11px] text-white/60">{t("appearance.preview.desc")}</div>
				</div>
			</Card>

			<Card>
				<Block>
					<Row label={t("appearance.theme.label")} desc={t("appearance.theme.desc")} />
					<div className="grid grid-cols-3 gap-2.5">
						{THEMES.map((themeDef) => (
							<button
								type="button"
								key={themeDef.id}
								className={cn(
									"group relative flex flex-col items-center gap-2 rounded-xl bg-white/3 p-2.5 text-center shadow-[inset_0_0_0_1px_var(--hairline)] transition-[box-shadow,background] duration-200 hover:bg-white/5",
									theme === themeDef.id && "shadow-[inset_0_0_0_2px_var(--accent)]",
								)}
								onClick={() => setSetting(appearanceSettings.theme, themeDef.id)}
							>
								<div
									className="relative flex h-9.5 w-full items-center justify-center rounded-lg overflow-hidden shadow-sm transition-transform duration-200 group-hover:scale-[1.02]"
									style={{
										background: themeDef.previewBg,
										border: `1px solid ${themeDef.previewBorder}`,
									}}
								>
									{themeDef.isGlass && <div className="absolute inset-0 bg-white/10 backdrop-blur-[4px]" />}
									<div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent" />
									<div
										className="relative flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
										style={{
											color: themeDef.isLight ? "#111" : "#fff",
											background: themeDef.isLight ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.15)",
											boxShadow: themeDef.isGlass ? "inset 0 1px 1px rgba(255,255,255,0.4)" : undefined,
										}}
									>
										<span className="size-1.5 rounded-full" style={{ backgroundColor: themeDef.previewAccent }} />
										<span>12:45</span>
									</div>
								</div>
								<div className="flex flex-col items-center">
									<span className="text-[12.5px] font-[650] leading-snug">{t(themeDef.name)}</span>
									<span className="text-[10.5px] text-text-dim line-clamp-1 mt-0.5">{t(themeDef.desc)}</span>
								</div>
							</button>
						))}
					</div>
				</Block>
			</Card>

			<Card>
				<Block>
					<Row label={t("appearance.style.label")} desc={t("appearance.style.desc")} />
					<div className="grid grid-cols-2 gap-2.5">
						{STYLES.map((s) => (
							<button
								type="button"
								key={s.id}
								className={cn(
									"flex flex-col gap-1 rounded-xl bg-white/3 px-2.5 pt-2.5 pb-3 text-left shadow-[inset_0_0_0_1px_var(--hairline)] transition-[box-shadow,background] duration-200 hover:bg-white/5",
									style === s.id && "shadow-[inset_0_0_0_2px_var(--accent)]",
								)}
								onClick={() => setSetting(appearanceSettings.style, s.id)}
							>
								<StylePreview style={s.id} rim={s.id === "windows" ? rim : []} />
								<span className="mt-1.5 text-[13.5px] font-[650]">{t(s.name)}</span>
								<Desc>{t(s.desc)}</Desc>
							</button>
						))}
					</div>
				</Block>
			</Card>

			<motion.section
				className={card()}
				initial={false}
				animate={{ opacity: windows ? 1 : 0.4 }}
				style={{ pointerEvents: windows ? "auto" : "none" }}
				inert={!windows}
			>
				<Block>
					<Row
						label={t("appearance.border.label")}
						desc={windows ? t("appearance.border.desc") : t("appearance.windowsOnly")}
					>
						<span className="text-[13px] text-text-dim">
							{border === "custom"
								? t("appearance.preset.custom")
								: t(BORDER_PRESETS.find((p) => p.id === border)?.name ?? "appearance.preset.none")}
						</span>
					</Row>
					<div className="flex flex-wrap gap-1.5">
						{BORDER_PRESETS.map((p) => (
							<Swatch
								key={p.id}
								fill={swatchBackground(p.colors)}
								outlined={!p.colors.length}
								title={t(p.name)}
								selected={border === p.id}
								onPick={() => setSetting(appearanceSettings.border, p.id)}
							/>
						))}
						<Swatch
							fill={swatchBackground(custom)}
							title={t("appearance.preset.custom")}
							selected={border === "custom"}
							onPick={() => setSetting(appearanceSettings.border, "custom")}
							edit
						/>
					</div>
					{border === "custom" &&
						[0, 1].map((index) => (
							<div key={index} className="flex flex-col gap-1">
								<Desc>{t(index ? "appearance.custom.end" : "appearance.custom.start")}</Desc>
								<div className="flex flex-wrap gap-1.5">
									{PALETTE.map((color) => (
										<Swatch
											key={color}
											small
											fill={color}
											title={color}
											selected={custom[index]?.toLowerCase() === color.toLowerCase()}
											onPick={() => {
												const next = [custom[0] ?? PALETTE[7], custom[1] ?? PALETTE[4]];
												next[index] = color;
												setSetting(appearanceSettings.customColors, next);
											}}
										/>
									))}
								</div>
							</div>
						))}
				</Block>

				<Row label={t("appearance.thickness.label")} disabled={!rim.length}>
					<Segmented
						options={THICKNESSES.map((n) => ({ value: n, label: t(`appearance.thickness.${n}`) }))}
						value={thickness}
						disabled={!rim.length}
						onChange={(n) => setSetting(appearanceSettings.thickness, n)}
					/>
				</Row>
				<ToggleRow def={appearanceSettings.animate} value={readSetting(values, appearanceSettings.animate)} />
				<ToggleRow def={appearanceSettings.glow} value={readSetting(values, appearanceSettings.glow)} />
				<ToggleRow def={appearanceSettings.idleClock} value={readSetting(values, appearanceSettings.idleClock)} />
				<Row
					label={t("appearance.tabsPosition.label")}
					desc={windows ? t("appearance.tabsPosition.desc") : t("appearance.windowsOnly")}
				>
					<Segmented
						options={[
							{ value: "top", label: t("appearance.tabsPosition.top") },
							{ value: "bottom", label: t("appearance.tabsPosition.bottom") },
						]}
						value={readSetting(values, appearanceSettings.tabsPosition)}
						disabled={!windows}
						onChange={(value) => setSetting(appearanceSettings.tabsPosition, value)}
					/>
				</Row>
			</motion.section>

			<Card>
				{glassSupported && (
					<Row label={t("appearance.glass.label")} desc={t("appearance.glass.desc")} disabled={isGlassTheme}>
						<Segmented
							options={GLASS_LEVELS.map((level) => ({ value: level, label: t(`appearance.glass.${level}`) }))}
							value={effectiveGlass}
							disabled={isGlassTheme}
							onChange={(level) => setSetting(appearanceSettings.glass, level)}
						/>
					</Row>
				)}
				<SliderRow
					def={appearanceSettings.scale}
					value={readSetting(values, appearanceSettings.scale)}
					min={85}
					max={115}
					step={5}
					unit="%"
					label={t("appearance.scale.label") || "Island Dimension Scale"}
					desc={t("appearance.scale.desc") || "Adjust the overall scale and proportion of the dynamic island."}
				/>
				<SegmentedRow
					def={appearanceSettings.settingsTheme}
					value={readSetting(values, appearanceSettings.settingsTheme)}
					options={[
						{ value: "auto", label: t("appearance.settingsTheme.auto") || "Match Island Theme" },
						{ value: "dark", label: t("appearance.settingsTheme.dark") || "Always Dark" },
					]}
					label={t("appearance.settingsTheme.label") || "Settings Window Theme"}
					desc={
						t("appearance.settingsTheme.desc") ||
						"Choose whether this Settings window dynamically reflects the active island theme or stays dark."
					}
				/>
			</Card>

			<Card>
				<Row as="label" label={t("appearance.hide.label")} desc={t("appearance.hide.desc")}>
					<Toggle checked={hidden} onChange={(v) => setSetting(ISLAND_HIDDEN_KEY, v)} />
				</Row>
			</Card>
		</>
	);
}

/** A miniature of each look. */
function StylePreview({ style, rim }: { style: IslandStyle; rim: string[] }) {
	const background = rimBackground(rim);
	return (
		<div className="relative h-18.5 overflow-hidden rounded-lg bg-[radial-gradient(120%_120%_at_80%_100%,#3b3a6b_0%,#16162a_60%,#0d0d17_100%)]">
			<div
				className={cn(
					"absolute left-1/2 grid h-5.5 -translate-x-1/2 place-items-center bg-black",
					style === "dynamic"
						? "top-0 w-23 rounded-b-xl before:absolute before:top-0 before:right-full before:size-2 before:bg-[radial-gradient(circle_at_0_100%,transparent_70%,#000_71%)] after:absolute after:top-0 after:left-full after:size-2 after:bg-[radial-gradient(circle_at_100%_100%,transparent_70%,#000_71%)]"
						: "top-2 w-20 rounded-[11px]",
				)}
			>
				{style === "windows" && <RimRing background={background} width={1.5} />}
				{style === "windows" && <span className="text-[9.5px] font-[650] text-white">9:41</span>}
			</div>
		</div>
	);
}

function Swatch({
	fill,
	title,
	selected,
	onPick,
	outlined,
	small,
	edit,
}: {
	fill: string;
	title: string;
	selected: boolean;
	onPick: () => void;
	outlined?: boolean;
	small?: boolean;
	edit?: boolean;
}) {
	return (
		<button
			type="button"
			className={cn(
				"grid size-8 place-items-center rounded-full shadow-[inset_0_0_0_2px_transparent] transition-shadow duration-150 hover:shadow-[inset_0_0_0_2px_rgba(255,255,255,0.35)]",
				small && "size-6",
				selected && "shadow-[inset_0_0_0_2px_#fff] hover:shadow-[inset_0_0_0_2px_#fff]",
			)}
			title={title}
			aria-pressed={selected}
			onClick={onPick}
		>
			<span
				className={cn(
					"grid size-[calc(100%-8px)] place-items-center rounded-full text-[11px] text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]",
					outlined && "shadow-[inset_0_0_0_1px_rgba(255,255,255,0.35)]",
				)}
				style={{ background: fill }}
			>
				{edit && <PencilIcon size={10} className="text-white" />}
			</span>
		</button>
	);
}
