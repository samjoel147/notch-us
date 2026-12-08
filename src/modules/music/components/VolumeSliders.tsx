import {
	BluetoothIcon,
	CheckIcon,
	HeadphonesIcon,
	MonitorIcon,
	MusicIcon,
	SlidersHorizontalIcon,
	SpeakerIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../../../core/cn";
import { useT } from "../../../core/i18n";
import { useIsland } from "../../../core/island";
import { playSoundEffect } from "../../../core/sound";
import { type AudioDeviceKind, type MusicState, setAudioDevice, setVolume, type Volume } from "../hooks/useMusic";

/** How long a change made here wins over the backend's (it polls every 0.5–1 s). */
const HOLD_MS = 1500;
const KEY_STEP = 0.05;

function getDeviceIcon(kind: AudioDeviceKind, size = 13) {
	switch (kind) {
		case "bluetooth":
			return <BluetoothIcon size={size} />;
		case "headphones":
			return <HeadphonesIcon size={size} />;
		case "display":
			return <MonitorIcon size={size} />;
		default:
			return <SpeakerIcon size={size} />;
	}
}

interface PopoverAnchor {
	right: number;
	top: number;
	bottom: number;
}

function measureAnchor(el: HTMLElement | null): PopoverAnchor | null {
	if (!el || typeof window === "undefined") return null;
	const r = el.getBoundingClientRect();
	return {
		right: Math.max(8, window.innerWidth - r.right),
		top: r.top,
		bottom: r.bottom,
	};
}

/** Polished volume sliders: player volume, computer master volume, mixer and router. */
export function VolumeSliders({ music, onInteract }: { music: MusicState | undefined; onInteract?: () => void }) {
	const t = useT();
	const island = useIsland();
	const [showMixer, setShowMixer] = useState(false);
	const [showDeviceRouter, setShowDeviceRouter] = useState(false);
	const [anchor, setAnchor] = useState<PopoverAnchor | null>(null);
	const routerRef = useRef<HTMLDivElement>(null);
	const routerPopoverRef = useRef<HTMLDivElement>(null);
	const mixerRef = useRef<HTMLDivElement>(null);
	const mixerPopoverRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const open = showDeviceRouter || showMixer;
		island.keepOpen(open, "volume-popover");
		return () => island.keepOpen(false, "volume-popover");
	}, [island, showDeviceRouter, showMixer]);

	useLayoutEffect(() => {
		if (showDeviceRouter) {
			setAnchor(measureAnchor(routerRef.current));
		} else if (showMixer) {
			setAnchor(measureAnchor(mixerRef.current));
		} else {
			setAnchor(null);
		}
	}, [showDeviceRouter, showMixer]);

	useEffect(() => {
		if (!showDeviceRouter) return;
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target as Node;
			if (routerRef.current?.contains(target) || routerPopoverRef.current?.contains(target)) return;
			setShowDeviceRouter(false);
		};
		window.addEventListener("pointerdown", onPointerDown);
		return () => window.removeEventListener("pointerdown", onPointerDown);
	}, [showDeviceRouter]);

	useEffect(() => {
		if (!showMixer) return;
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target as Node;
			if (mixerRef.current?.contains(target) || mixerPopoverRef.current?.contains(target)) return;
			setShowMixer(false);
		};
		window.addEventListener("pointerdown", onPointerDown);
		return () => window.removeEventListener("pointerdown", onPointerDown);
	}, [showMixer]);

	if (!music) return null;

	const devices = music.devices ?? [];
	const activeDevice = devices.find((d) => d.isDefault) ?? devices[0];

	// Primary volume slider in footer: System master volume takes precedence, fallback to player app volume
	const isMasterVolume = Boolean(music.volume);
	const primaryVolume = music.volume ?? music.appVolume;
	const primaryName = isMasterVolume
		? activeDevice?.name || t("music.computer")
		: music.appDevice
			? `${music.appName} · ${music.appDevice}`
			: music.appName;
	const primaryIcon = isMasterVolume ? (
		getDeviceIcon(activeDevice?.kind ?? "speakers", 13)
	) : music.appIcon ? (
		<img src={music.appIcon} alt="" draggable={false} className="size-3.5" />
	) : (
		<MusicIcon size={12} />
	);

	const handlePrimaryVolumeChange = (change: Partial<Volume>) => {
		onInteract?.();
		if (isMasterVolume) {
			setVolume({ target: "system", ...change }).catch(() => {});
		} else if (music.appId) {
			setVolume({ target: "app", appId: music.appId, ...change }).catch(() => {});
		}
	};

	const otherApps = (music.apps ?? []).filter((app) => {
		const appName = music.appName?.toLowerCase() || "";
		const currentStem = music.appId?.toLowerCase() || "";
		const targetName = app.name.toLowerCase();
		const matchesName = appName && (appName.includes(targetName) || targetName.includes(appName));
		const matchesId = currentStem !== "" && currentStem.includes(targetName);
		return !matchesName && !matchesId;
	});

	const hasMixer = (isMasterVolume && Boolean(music.appVolume)) || otherApps.length > 0;
	if (!primaryVolume && devices.length === 0 && !hasMixer) return null;

	const openDownward = anchor ? anchor.top < 190 : true;
	const popoverPosStyle = anchor
		? openDownward
			? { right: anchor.right, top: anchor.bottom + 8 }
			: { right: anchor.right, top: anchor.top - 8, transform: "translateY(-100%)" }
		: undefined;

	return (
		<div className="relative flex items-center gap-1.5 select-none shrink-0" data-no-drag>
			{primaryVolume && (
				<VolumeSlider
					key={isMasterVolume ? "system" : music.appId || "app"}
					name={primaryName}
					volume={primaryVolume}
					icon={primaryIcon}
					onChange={handlePrimaryVolumeChange}
				/>
			)}

			{devices.length > 0 && (
				<div ref={routerRef} className="relative shrink-0">
					<button
						type="button"
						className={cn(
							"flex h-7 max-w-22 sm:max-w-24 items-center gap-1.5 rounded-[12px] bg-card hover:bg-white/10 dark:hover:bg-white/15 border border-hairline px-2 shadow-xs text-text-dim transition-all duration-200 active:scale-95 shrink-0 cursor-pointer",
							showDeviceRouter && "bg-white/[0.18] text-text ring-1 ring-accent/40 border-hairline",
						)}
						title={activeDevice ? `${activeDevice.name} · ${t("music.switchOutput")}` : t("music.audioOutput")}
						onClick={() => {
							setShowDeviceRouter((v) => !v);
							setShowMixer(false);
						}}
					>
						<span className="shrink-0 text-accent">{getDeviceIcon(activeDevice?.kind ?? "speakers", 12)}</span>
						<span className="truncate text-[11px] font-medium tracking-tight">
							{activeDevice?.name || t("music.audioOutput")}
						</span>
					</button>

					{showDeviceRouter &&
						anchor &&
						typeof document !== "undefined" &&
						createPortal(
							<div
								ref={routerPopoverRef}
								data-hit="true"
								data-no-drag
								style={popoverPosStyle}
								onClick={(e) => e.stopPropagation()}
								className="fixed z-50 flex max-h-56 w-60 flex-col gap-1 overflow-y-auto rounded-2xl bg-island p-2 shadow-2xl backdrop-blur-2xl border border-hairline text-text [scrollbar-width:none]"
							>
								<div className="flex items-center justify-between px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-text-faint">
									<span>{t("music.audioOutput")}</span>
									<span className="text-[9px] font-medium lowercase opacity-70">{devices.length}</span>
								</div>
								{devices.map((device) => {
									const isSelected = device.isDefault;
									return (
										<button
											key={device.id}
											type="button"
											className={cn(
												"flex items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[11.5px] transition-all duration-150 group cursor-pointer",
												isSelected
													? "bg-accent/15 text-accent font-medium shadow-xs"
													: "text-text-dim hover:bg-card hover:text-text active:scale-[0.98]",
											)}
											onClick={() => {
												onInteract?.();
												setAudioDevice(device.id).catch(() => {});
												setShowDeviceRouter(false);
											}}
										>
											<span
												className={cn("shrink-0", isSelected ? "text-accent" : "text-text-muted group-hover:text-text")}
											>
												{getDeviceIcon(device.kind, 13)}
											</span>
											<span className="flex-1 truncate" title={device.name}>
												{device.name}
											</span>
											{isSelected && <CheckIcon size={12} className="shrink-0 text-accent" />}
										</button>
									);
								})}
							</div>,
							document.body,
						)}
				</div>
			)}

			{hasMixer && (
				<div ref={mixerRef} className="relative shrink-0">
					<button
						type="button"
						className={cn(
							"grid size-7 place-items-center rounded-[12px] bg-card hover:bg-white/10 dark:hover:bg-white/15 border border-hairline shadow-xs text-text-dim transition-all duration-200 active:scale-92 shrink-0 cursor-pointer",
							showMixer && "bg-white/[0.18] text-text border-hairline",
						)}
						title={t("music.mixer")}
						onClick={() => {
							setShowMixer((v) => !v);
							setShowDeviceRouter(false);
						}}
					>
						<SlidersHorizontalIcon size={12} />
					</button>

					{showMixer &&
						anchor &&
						typeof document !== "undefined" &&
						createPortal(
							<div
								ref={mixerPopoverRef}
								data-hit="true"
								data-no-drag
								style={popoverPosStyle}
								onClick={(e) => e.stopPropagation()}
								className="fixed z-50 flex max-h-56 w-60 flex-col gap-1.5 overflow-y-auto rounded-2xl bg-island p-2 shadow-2xl backdrop-blur-xl border border-hairline text-text [scrollbar-width:none]"
							>
								<span className="px-1.5 text-[11px] font-semibold text-text-faint">{t("music.mixer")}</span>
								{/* Current playing app volume in mixer if master is on the main bar */}
								{isMasterVolume && music.appVolume && (
									<VolumeSlider
										name={music.appDevice ? `${music.appName} · ${music.appDevice}` : music.appName}
										volume={music.appVolume}
										icon={
											music.appIcon ? (
												<img src={music.appIcon} alt="" draggable={false} className="size-3.5" />
											) : (
												<MusicIcon size={12} />
											)
										}
										onChange={(change) => {
											onInteract?.();
											setVolume({ target: "app", appId: music.appId, ...change }).catch(() => {});
										}}
									/>
								)}
								{otherApps.length > 0 && (
									<span className="px-1.5 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-text-faint">
										{t("music.otherApps")}
									</span>
								)}
								{otherApps.map((app) => (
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
										onChange={(change) => {
											onInteract?.();
											setVolume({ target: "pid", pid: app.pid, ...change }).catch(() => {});
										}}
									/>
								))}
							</div>,
							document.body,
						)}
				</div>
			)}
		</div>
	);
}

export function VolumeSlider({
	name,
	volume,
	icon,
	onChange,
}: {
	name: string;
	volume: Volume;
	icon: ReactNode;
	onChange: (change: Partial<Volume>) => void;
}) {
	const t = useT();
	const island = useIsland();
	// What the user just set, shown until the backend has caught up.
	const [local, setLocal] = useState<Volume | null>(null);
	const holdTimer = useRef<number | undefined>(undefined);
	useEffect(() => () => window.clearTimeout(holdTimer.current), []);
	const shown = local ?? volume;

	const change = (next: Partial<Volume>) => {
		setLocal({ ...shown, ...next });
		window.clearTimeout(holdTimer.current);
		holdTimer.current = window.setTimeout(() => setLocal(null), HOLD_MS);
		playSoundEffect("click");
		onChange(next);
	};
	// Turning a muted slider up unmutes it, like the Windows mixer.
	const setLevel = (level: number) => {
		level = Math.round(Math.min(1, Math.max(0, level)) * 100) / 100;
		if (level === shown.level && !(shown.muted && level > 0)) return;
		change(shown.muted && level > 0 ? { level, muted: false } : { level });
	};
	const slide = (e: React.PointerEvent<HTMLDivElement>) => {
		const r = e.currentTarget.getBoundingClientRect();
		if (r.width <= 0) return;
		setLevel((e.clientX - r.left) / r.width);
	};

	const percent = Math.round(shown.level * 100);
	const [dragging, setDragging] = useState(false);

	return (
		<div
			className={cn(
				"group/vol flex h-7 shrink-0 items-center gap-1.5 rounded-[12px] bg-card hover:bg-white/10 dark:hover:bg-white/15 border border-hairline shadow-xs pr-2 pl-1.5 transition-colors duration-200",
				dragging && "border-accent/45 bg-white/12",
			)}
			onClick={(e) => e.stopPropagation()}
			onWheel={(e) => {
				if (Math.abs(e.deltaY) < 4) return;
				e.stopPropagation();
				const delta = -Math.sign(e.deltaY) * 0.04;
				setLevel(shown.level + delta);
			}}
		>
			<button
				type="button"
				className={cn(
					"grid size-4.5 place-items-center text-text-dim transition-[opacity,color,transform] duration-200 hover:text-text active:scale-88 [&_img]:size-3.5 cursor-pointer",
					shown.muted && "opacity-40 text-danger",
				)}
				title={t(shown.muted ? "music.unmute" : "music.mute", { name })}
				onClick={() => change({ muted: !shown.muted })}
			>
				{icon}
			</button>

			<div
				className="group/track relative flex h-full w-14 sm:w-16 min-w-8 flex-none cursor-pointer touch-none items-center outline-none"
				role="slider"
				tabIndex={0}
				title={`${name} · ${percent}%`}
				aria-label={t("music.volume", { name })}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent}
				onPointerDown={(e) => {
					e.stopPropagation();
					e.currentTarget.setPointerCapture(e.pointerId);
					setDragging(true);
					island.keepOpen(true, "volume");
					slide(e);
				}}
				onPointerMove={(e) => {
					if (e.currentTarget.hasPointerCapture(e.pointerId)) slide(e);
				}}
				onPointerUp={() => {
					setDragging(false);
					island.keepOpen(false, "volume");
				}}
				onLostPointerCapture={() => {
					setDragging(false);
					island.keepOpen(false, "volume");
				}}
				onKeyDown={(e) => {
					const step = { ArrowRight: KEY_STEP, ArrowUp: KEY_STEP, ArrowLeft: -KEY_STEP, ArrowDown: -KEY_STEP }[e.key];
					if (step === undefined) return;
					e.preventDefault();
					setLevel(shown.level + step);
				}}
			>
				<div className="relative h-1.25 w-full overflow-hidden rounded-full bg-black/20 dark:bg-white/16 transition-[height] duration-150 ease-[ease] group-hover/vol:h-1.75 group-focus-visible/track:h-1.75">
					<div
						className={cn(
							"absolute inset-y-0 left-0 rounded-full bg-accent transition-[width] duration-100 ease-out shadow-[0_0_8px_var(--accent,rgba(255,255,255,0.3))]",
							shown.muted && "bg-text/35 shadow-none",
						)}
						style={{ width: `${shown.level * 100}%` }}
					/>
				</div>
				{/* Subtle Thumb on Hover / Drag */}
				<div
					className={cn(
						"pointer-events-none absolute top-1/2 -translate-y-1/2 size-2.5 rounded-full bg-white shadow-[0_0_6px_rgba(0,0,0,0.45)] transition-[opacity,transform] duration-150",
						dragging
							? "opacity-100 scale-110"
							: "opacity-0 scale-75 group-hover/vol:opacity-100 group-hover/vol:scale-100",
					)}
					style={{ left: `calc(${shown.level * 100}% - 5px)` }}
				/>
			</div>

			<span
				className={cn(
					"min-w-6.5 text-right text-[10px] font-mono font-semibold tabular-nums transition-colors duration-150",
					shown.muted
						? "text-text-faint line-through"
						: dragging
							? "text-text"
							: "text-text-dim group-hover/vol:text-text",
				)}
			>
				{percent}%
			</span>
		</div>
	);
}
