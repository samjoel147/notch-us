import { PinIcon, SearchIcon, SettingsIcon } from "lucide-react";
import { motion } from "motion/react";
import { type CSSProperties, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { command } from "../../core/bridge";
import { cn } from "../../core/cn";
import { useT } from "../../core/i18n";
import { useIsland } from "../../core/island";
import type { ModuleEntry } from "../../core/types";

/** Launcher grid: tiles per row, tile height and gap (px). */
const LAUNCHER_COLS = 4;
const TILE_H = 74;
const TILE_GAP = 9;
const SEARCH_BAR_H = 42;

export function launcherSize(count: number) {
	const rows = Math.max(1, Math.ceil(count / LAUNCHER_COLS));
	return { width: 560, height: 32 + SEARCH_BAR_H + rows * TILE_H + (rows - 1) * TILE_GAP };
}

interface QuickAction {
	id: string;
	label: string;
	icon: React.ReactNode;
	run: () => void;
}

/** Every enabled module as an elevated VisionOS app card, with instant Command Palette filtering. */
export function Launcher({ entries, onSelect }: { entries: ModuleEntry[]; onSelect: (id: string) => void }) {
	const t = useT();
	const island = useIsland();
	const [query, setQuery] = useState("");
	const [activeIdx, setActiveIdx] = useState(0);
	const inputRef = useRef<HTMLInputElement>(null);

	useEffect(() => () => island.keepOpen(false, "launcher-search"), [island]);

	const q = query.trim().toLowerCase();

	const quickActions: QuickAction[] = useMemo(
		() => [
			{
				id: "action:settings",
				label: t("tray.settings") || "Settings",
				icon: <SettingsIcon size={14} />,
				run: () => {
					command("open_settings");
					island.collapse();
				},
			},
			{
				id: "action:collapse",
				label: t("launcher.collapse"),
				icon: <PinIcon size={14} />,
				run: () => island.collapse(),
			},
		],
		[t, island],
	);

	const filteredModules = useMemo(() => {
		if (!q) return entries;
		return entries.filter(({ module }) => {
			const label = t(module.title).toLowerCase();
			return label.includes(q) || module.id.toLowerCase().includes(q);
		});
	}, [entries, q, t]);

	const filteredActions = useMemo(() => {
		if (!q) return [];
		return quickActions.filter((a) => a.label.toLowerCase().includes(q));
	}, [quickActions, q]);

	const totalItems = filteredModules.length + filteredActions.length;

	const focusSearch = useCallback(() => {
		command("focus_island");
		window.setTimeout(() => inputRef.current?.focus(), 30);
	}, []);

	// Focus search bar on `/` anywhere inside the launcher.
	useEffect(() => {
		const onKey = (e: globalThis.KeyboardEvent) => {
			if (e.key === "/" && document.activeElement !== inputRef.current) {
				e.preventDefault();
				focusSearch();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [focusSearch]);

	const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "ArrowDown" || e.key === "ArrowRight") {
			if (!totalItems) return;
			e.preventDefault();
			setActiveIdx((i) => (i + 1) % totalItems);
		} else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
			if (!totalItems) return;
			e.preventDefault();
			setActiveIdx((i) => (i - 1 + totalItems) % totalItems);
		} else if (e.key === "Enter" && totalItems > 0) {
			e.preventDefault();
			const idx = Math.min(activeIdx, totalItems - 1);
			if (idx < filteredModules.length) {
				onSelect(filteredModules[idx].module.id);
			} else {
				filteredActions[idx - filteredModules.length]?.run();
			}
		} else if (e.key === "Escape" && query) {
			e.preventDefault();
			setQuery("");
			setActiveIdx(0);
		}
	};

	return (
		<div className="flex h-full flex-col gap-2.5" onClick={(e) => e.stopPropagation()}>
			{/* Command Palette Quick Search */}
			<div
				className="flex h-8.5 items-center gap-2 rounded-xl border border-hairline bg-card/80 px-2.5 shadow-xs focus-within:border-accent/50 transition-colors"
				data-no-drag
				onMouseDown={focusSearch}
			>
				<SearchIcon size={13} className="shrink-0 text-text-dim" />
				<input
					ref={inputRef}
					type="text"
					value={query}
					onChange={(e) => {
						setQuery(e.target.value);
						setActiveIdx(0);
					}}
					onKeyDown={onKeyDown}
					onFocus={() => island.keepOpen(true, "launcher-search")}
					onBlur={() => island.keepOpen(false, "launcher-search")}
					placeholder={t("launcher.searchPlaceholder")}
					className="min-w-0 flex-1 bg-transparent text-[12px] text-text outline-none placeholder:text-text-faint"
				/>
				{query && (
					<button
						type="button"
						onClick={() => {
							setQuery("");
							setActiveIdx(0);
						}}
						className="rounded px-1 text-[10px] font-semibold text-text-dim hover:text-text cursor-pointer"
					>
						ESC
					</button>
				)}
			</div>

			<div
				className="grid min-h-0 flex-1 overflow-y-auto [scrollbar-width:none]"
				style={{ gridTemplateColumns: `repeat(${LAUNCHER_COLS}, 1fr)`, gridAutoRows: TILE_H, gap: TILE_GAP }}
				data-scroll
			>
				{filteredModules.map(({ module, view }, i) => {
					const highlighted = q.length > 0 && i === activeIdx;
					return (
						<motion.button
							key={module.id}
							className={cn(
								"group relative flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-[18px] bg-card p-2 text-text-dim border border-hairline shadow-xs hover:border-[var(--tab-accent)]/50 hover:text-text hover:shadow-md transition-all duration-200 cursor-pointer",
								highlighted && "border-[var(--tab-accent)]/70 text-text ring-1 ring-[var(--tab-accent)]/40",
							)}
							style={{ "--tab-accent": view.accent ?? "#fff" } as CSSProperties}
							whileHover={{ y: -2, scale: 1.02 }}
							whileTap={{ scale: 0.96 }}
							initial={{ opacity: 0, scale: 0.92 }}
							animate={{ opacity: 1, scale: 1 }}
							transition={{ delay: 0.015 * i, type: "spring", stiffness: 420, damping: 28 }}
							onClick={(e) => {
								e.stopPropagation();
								onSelect(module.id);
							}}
						>
							<div
								className="relative flex size-7 items-center justify-center transition-transform duration-200 group-hover:scale-110"
								style={{ "--icon-accent": view.accent } as CSSProperties}
							>
								<span className="grid size-6 place-items-center text-[var(--icon-accent,var(--text))] [&_svg]:size-5 [&_img]:size-6 [&_img]:rounded-md">
									{view.icon}
								</span>
								{view.active && (
									<span className="absolute -top-1 -right-1 size-2 rounded-full bg-ok shadow-[0_0_0_1.5px_var(--island,#000)] animate-pulse" />
								)}
							</div>
							<span className="max-w-full truncate text-[11.5px] font-semibold tracking-tight">{t(module.title)}</span>
						</motion.button>
					);
				})}

				{filteredActions.map((action, i) => {
					const idx = filteredModules.length + i;
					const highlighted = q.length > 0 && idx === activeIdx;
					return (
						<motion.button
							key={action.id}
							type="button"
							className={cn(
								"group relative flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-[18px] bg-card/70 p-2 text-text-dim border border-dashed border-hairline shadow-xs hover:border-accent/50 hover:text-text transition-all duration-200 cursor-pointer",
								highlighted && "border-accent/70 text-text ring-1 ring-accent/40",
							)}
							whileTap={{ scale: 0.96 }}
							onClick={(e) => {
								e.stopPropagation();
								action.run();
							}}
						>
							<span className="grid size-6 place-items-center text-accent">{action.icon}</span>
							<span className="max-w-full truncate text-[11.5px] font-semibold tracking-tight">{action.label}</span>
						</motion.button>
					);
				})}

				{totalItems === 0 && (
					<div className="col-span-4 flex items-center justify-center py-4 text-[12px] text-text-faint">
						{t("launcher.empty")}
					</div>
				)}
			</div>
		</div>
	);
}
