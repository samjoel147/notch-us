import { motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAppearance } from "../core/appearance";
import { useTauriEvent } from "../core/bridge";
import { cn } from "../core/cn";
import { useSyncLocale } from "../core/i18n";
import { type IslandApi, IslandContext } from "../core/island";
import { setIslandControls } from "../core/plugins/host";
import { useThemeSync } from "../core/theme";
import { useGlass } from "../core/useGlass";
import { useHitRects } from "../core/useHitRects";
import { useIslandController } from "../core/useIslandController";
import { useIslandDrag } from "../core/useIslandDrag";
import { modules } from "../modules";
import { requestAskFocus } from "../modules/ask/store";
import { requestFindFocus } from "../modules/find/store";
import { RhythmAura } from "../modules/music/components/RhythmAura";
import { AmbientBubbles, SecondaryBubble } from "./island/Bubbles";
import { islandContent } from "./island/content";
import { GlassProbes } from "./island/GlassProbes";
import { ambientWidth, BUBBLE, BUBBLE_GAP, geometry, maxHeight, variantOf } from "./island/geometry";
import { launcherSize } from "./island/Launcher";
import { Rim } from "./island/Rim";
import { Surface } from "./island/Surface";
import { useIslandFileDrop } from "./island/useIslandFileDrop";
import { PluginBackgrounds } from "./plugins/PluginBackgrounds";

export function Island() {
	const ctl = useIslandController(modules);
	const { mode, primary, secondary, focused } = ctl;
	const look = useAppearance();
	useThemeSync(look.theme);
	const windows = look.style === "windows";
	const v = variantOf(look);
	useHitRects();
	useGlass(look.glass);
	useSyncLocale();
	useIslandFileDrop(ctl);

	const baseBigSize = ctl.launcher ? launcherSize(ctl.entries.length) : focused?.view.expandedSize;
	const [contentEl, setContentEl] = useState<HTMLDivElement | null>(null);
	const [extraHeight, setExtraHeight] = useState(0);
	const extraHeightRef = useRef(0);
	extraHeightRef.current = extraHeight;
	const shellRef = useRef<HTMLDivElement>(null);

	const handleContentEl = useCallback((el: HTMLDivElement | null) => {
		setContentEl((prev) => {
			if (el !== null) return el;
			return prev && !prev.isConnected ? null : prev;
		});
	}, []);

	const big = mode === "expanded" || mode === "peek";
	const hidden = mode === "hidden";
	const swallowed = mode === "swallowed";
	const resting = mode === "compact" || mode === "idle";
	const showSecondary = mode === "compact" && secondary !== undefined;
	const transition = big ? v.expandSpring : v.shellSpring;

	const bigSize = useMemo(
		() =>
			baseBigSize ? { width: baseBigSize.width, height: baseBigSize.height + (big ? extraHeight : 0) } : undefined,
		[baseBigSize, big, extraHeight],
	);
	const g = geometry(v, look, mode, bigSize, primary);

	const content = islandContent(ctl, look, v, handleContentEl);

	// Reset dynamic overflow adjustment whenever the active panel or its base size changes.
	const baseHeight = baseBigSize?.height;
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset overflow compensation on view/size change
	useEffect(() => {
		setExtraHeight(0);
	}, [content.key, mode, baseHeight]);

	const measureOverflow = useCallback(() => {
		if (!big || !contentEl || !shellRef.current || !baseBigSize) return;
		// Ignore mid-spring frames before the shell has reached its target height.
		if (shellRef.current.clientHeight < g.height - 2) return;
		const tabOverhead = mode === "expanded" ? v.tabBar : 0;
		const heightCap = maxHeight(look.scale, v.top);
		const maxExtra = Math.max(0, heightCap - tabOverhead - baseBigSize.height);
		const currentExtra = extraHeightRef.current;
		const overflow = Math.ceil(contentEl.scrollHeight - contentEl.clientHeight);
		if (overflow > 2) {
			setExtraHeight(Math.min(currentExtra + overflow, maxExtra));
			return;
		}
		if (currentExtra > 0) {
			const baseInner = Math.max(0, contentEl.clientHeight - currentExtra);
			const prevHeight = contentEl.style.height;
			const prevFlex = contentEl.style.flex;
			contentEl.style.flex = "none";
			contentEl.style.height = `${baseInner}px`;
			const needed = Math.max(0, Math.ceil(contentEl.scrollHeight - baseInner));
			contentEl.style.height = prevHeight;
			contentEl.style.flex = prevFlex;
			const clamped = Math.min(needed > 2 ? needed : 0, maxExtra);
			if (Math.abs(clamped - currentExtra) > 2) {
				setExtraHeight(clamped);
			}
		}
	}, [big, contentEl, g.height, baseBigSize, mode, v.tabBar, v.top, look.scale]);

	useEffect(() => {
		if (!big || !contentEl) return;
		const ro = new ResizeObserver(measureOverflow);
		ro.observe(contentEl);
		if (contentEl.firstElementChild) ro.observe(contentEl.firstElementChild);
		measureOverflow();
		return () => ro.disconnect();
	}, [big, contentEl, measureOverflow]);

	const drag = useIslandDrag({
		width: g.width,
		leftExtra: g.ear + (resting ? ambientWidth(ctl.entries.filter((e) => e.view.ambient).length) : 0),
		rightExtra: g.ear + (showSecondary ? BUBBLE_GAP + BUBBLE : 0),
		scale: look.scale,
		canReturn: !big,
		onDragChange: ctl.lockHover,
	});

	// Global shortcut: the page opens (controller) and its input takes the keyboard.
	useTauriEvent("island://ask", requestAskFocus);
	useTauriEvent("island://find", requestFindFocus);

	const api: IslandApi = useMemo(
		() => ({ mode, tab: ctl.tab, expand: ctl.expand, collapse: ctl.collapse, keepOpen: ctl.keepOpen }),
		[mode, ctl.tab, ctl.expand, ctl.collapse, ctl.keepOpen],
	);

	// What plugins may ask of the island (`island.expand` / `collapse`).
	useEffect(() => {
		setIslandControls({ expand: ctl.expand, collapse: ctl.collapse });
		return () => setIslandControls(null);
	}, [ctl.expand, ctl.collapse]);

	const rim = windows ? <Rim look={look} /> : null;
	const bubble = { transition: v.shellSpring, rim, onOpen: ctl.expand };

	return (
		<IslandContext.Provider value={api}>
			<PluginBackgrounds />
			<div className="pointer-events-none fixed inset-0 flex items-start justify-center">
				{/* The tray's black hole: the island spins into its own center and comes back out. */}
				<motion.div
					className="pointer-events-none relative flex origin-top justify-center"
					// Spinning away can't be followed by a rectangular cutout.
					{...(swallowed ? { "data-glass-off": true } : {})}
					initial={false}
					animate={swallowed ? { scale: 0, rotate: -200, opacity: 0 } : { scale: look.scale, rotate: 0, opacity: 1 }}
					transition={
						swallowed
							? { duration: 0.46, ease: [0.55, 0, 1, 0.45] }
							: { duration: 0.56, ease: [0.34, 1.4, 0.64, 1], opacity: { duration: 0.26 } }
					}
				>
					<motion.div
						ref={shellRef}
						className={cn(
							"pointer-events-auto relative touch-none will-change-[width,height,transform]",
							drag.dragging && "cursor-grabbing **:cursor-grabbing",
						)}
						{...(hidden || swallowed ? {} : { "data-hit": true })}
						{...ctl.domHover}
						style={{ ...drag.style, marginTop: v.top }}
						onPointerDown={drag.onPointerDown}
						onClickCapture={drag.onClickCapture}
						onUpdate={drag.onShellUpdate}
						onAnimationComplete={measureOverflow}
						onWheel={ctl.onWheel}
						initial={false}
						animate={{
							width: g.width,
							height: g.height,
							opacity: hidden ? 0 : 1,
							y: hidden ? -g.height - 12 - v.top : 0,
						}}
						transition={transition}
						onClick={() => resting && ctl.expand()}
					>
						{/* Concave "ears" that blend the notch into the top edge of the screen. */}
						{!windows && (
							<>
								<motion.span
									data-glass="earLeft"
									className="pointer-events-none absolute top-0 right-full bg-[radial-gradient(circle_at_0_100%,transparent_70%,var(--island)_71%)]"
									initial={false}
									animate={{ width: g.ear, height: g.ear }}
									transition={v.shellSpring}
								>
									<GlassProbes />
								</motion.span>
								<motion.span
									data-glass="earRight"
									className="pointer-events-none absolute top-0 left-full bg-[radial-gradient(circle_at_100%_100%,transparent_70%,var(--island)_71%)]"
									initial={false}
									animate={{ width: g.ear, height: g.ear }}
									transition={v.shellSpring}
								>
									<GlassProbes />
								</motion.span>
							</>
						)}

						<RhythmAura />

						<Surface g={g} big={big} look={look} transition={transition} contentKey={content.key} rim={rim}>
							{content.node}
						</Surface>

						<AmbientBubbles entries={ctl.entries} visible={resting} shrunk={mode === "idle" && !windows} {...bubble} />
						<SecondaryBubble entry={showSecondary ? secondary : undefined} {...bubble} />
					</motion.div>
				</motion.div>
			</div>
		</IslandContext.Provider>
	);
}
