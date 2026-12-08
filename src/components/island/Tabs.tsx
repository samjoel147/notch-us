import { LayoutGridIcon, PinIcon, SettingsIcon } from "lucide-react";
import { motion, type Transition } from "motion/react";
import type { CSSProperties, ReactNode } from "react";
import { tv } from "tailwind-variants";
import { command } from "../../core/bridge";
import { useT } from "../../core/i18n";
import type { ModuleEntry } from "../../core/types";
import { LAUNCHER } from "../../core/useIslandController";

const tabs = tv({
	slots: {
		/** Base row holding the dock capsule and floating edge action buttons. */
		base: "relative mb-2.5 flex items-center gap-1.5 pr-9.5",
		capsule: "flex items-center gap-1",
		tab: "relative flex h-7.5 items-center gap-1.75 rounded-[15px] pr-3 pl-2 text-[13px] font-semibold text-text-dim whitespace-nowrap shrink-0 select-none transition-colors duration-200 hover:text-text",
		pill: "absolute inset-0 rounded-[inherit] bg-white/10 shadow-[inset_0_0_0_1px_var(--hairline)]",
		part: "relative flex items-center justify-center whitespace-nowrap shrink-0 [&_svg]:size-4 [&_img]:size-4.5",
		dot: "relative size-1.25 rounded-full bg-ok shrink-0",
		extra: "ml-auto flex items-center gap-1.5",
		actions: "ml-auto flex items-center gap-1",
		gear: "grid size-7.5 place-items-center rounded-full text-text-dim transition-colors duration-200 hover:bg-black/5 dark:hover:bg-white/8 hover:text-text",
		pin: "grid size-7.5 place-items-center rounded-full text-text-dim transition-colors duration-200 hover:bg-black/5 dark:hover:bg-white/8 hover:text-text",
	},
	variants: {
		active: { true: { tab: "text-text" } },
		pinned: { true: { pin: "bg-black/8 dark:bg-white/10 text-text shadow-[inset_0_0_0_1px_var(--hairline)]" } },
		launcher: { true: { tab: "w-7.5 justify-center p-0" } },
		/** Windows Island: floating frosted glass capsule dock. */
		iconsOnly: {
			true: {
				tab: "size-7 justify-center rounded-full p-0 text-text-dim transition-all duration-200 hover:bg-black/5 dark:hover:bg-white/[0.08] hover:ring-1 hover:ring-[color-mix(in_srgb,var(--tab-accent)_45%,transparent)] hover:text-text active:scale-92",
				pill: "rounded-full bg-white/90 dark:bg-white/[0.16] ring-[1.5px] ring-[color-mix(in_srgb,var(--tab-accent)_80%,transparent)] shadow-[0_2px_8px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.28)] backdrop-blur-md",
				dot: "absolute bottom-0.5 left-1/2 -translate-x-1/2 size-1 rounded-full bg-ok shadow-[0_0_4px_var(--ok)]",
				capsule:
					"mx-auto flex items-center gap-1 rounded-full border border-black/[0.06] bg-black/[0.05] p-1 shadow-[0_4px_14px_rgba(0,0,0,0.06),inset_0_1px_0_rgba(255,255,255,0.65)] backdrop-blur-xl dark:border-white/[0.1] dark:bg-black/45 dark:shadow-[0_8px_24px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.1)]",
			},
		},
		bottom: {
			true: { base: "m-0 mt-2.5 w-full justify-between px-1", extra: "ml-1.5" },
		},
	},
	compoundVariants: [
		{ iconsOnly: true, active: true, class: { tab: "text-text font-semibold" } },
		{ iconsOnly: true, launcher: true, class: { tab: "w-7 [--tab-accent:var(--text)]" } },
	],
});

export function Tabs({
	entries,
	current,
	onSelect,
	iconsOnly,
	bottom,
	transition,
	extra,
	pinned,
	onPin,
}: {
	entries: ModuleEntry[];
	current: string | null;
	onSelect: (id: string) => void;
	iconsOnly: boolean;
	/** Below the content (Windows Island): centered. */
	bottom: boolean;
	transition: Transition;
	/** The open module's `tabBarExtra`, shown next to the gear. */
	extra?: ReactNode;
	/** Kept open whatever the pointer does; the pin button sits at the far right. */
	pinned: boolean;
	onPin: (pinned: boolean) => void;
}) {
	const t = useT();
	const s = tabs({ iconsOnly, bottom });
	const pill = <motion.span layoutId="tab-pill" className={s.pill()} transition={transition} />;
	return (
		<div className={s.base()}>
			<div className={s.capsule()}>
				{entries.map(({ module, view }) => {
					const selected = current === module.id;
					return (
						<button
							type="button"
							key={module.id}
							className={s.tab({ active: selected })}
							title={selected && !iconsOnly ? undefined : t(module.title)}
							style={{ "--tab-accent": view.accent || "var(--accent)" } as CSSProperties}
							onClick={() => onSelect(module.id)}
						>
							{selected && pill}
							<span className={s.part()}>{view.icon}</span>
							{/* Many modules: only the open tab spells out its name. */}
							{!iconsOnly && selected && <span className={s.part()}>{t(module.title)}</span>}
							{view.active && !selected && <span className={s.dot()} />}
						</button>
					);
				})}
				<button
					type="button"
					className={s.tab({ active: current === LAUNCHER, launcher: true })}
					title={t("layout.launcher")}
					onClick={(e) => {
						e.stopPropagation();
						onSelect(LAUNCHER);
					}}
				>
					{current === LAUNCHER && pill}
					<span className={s.part()}>
						<LayoutGridIcon size={14} />
					</span>
				</button>
			</div>

			{/* Sliders inside: pressing them must not drag the island. */}
			{extra && (
				<div className={s.extra()} data-no-drag>
					{extra}
				</div>
			)}

			<div className={s.actions()}>
				<motion.button
					className={s.gear()}
					title={t("island.settings")}
					whileHover={{ rotate: 45 }}
					whileTap={{ scale: 0.85 }}
					transition={{ type: "spring", stiffness: 300, damping: 15 }}
					onClick={(e) => {
						e.stopPropagation();
						command("open_settings");
					}}
				>
					<SettingsIcon size={15} />
				</motion.button>
				<motion.button
					className={s.pin({ pinned })}
					title={t(pinned ? "island.unpin" : "island.pin")}
					aria-pressed={pinned}
					whileTap={{ scale: 0.85 }}
					onClick={(e) => {
						e.stopPropagation();
						onPin(!pinned);
					}}
				>
					<motion.span
						className="grid place-items-center"
						initial={false}
						animate={{ rotate: pinned ? 0 : 45 }}
						transition={{ type: "spring", stiffness: 300, damping: 18 }}
					>
						<PinIcon size={14} fill={pinned ? "currentColor" : "none"} />
					</motion.span>
				</motion.button>
			</div>
		</div>
	);
}
