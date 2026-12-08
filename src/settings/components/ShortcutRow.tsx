import { XIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { IconButton } from "../../components/ui/button";
import { Row } from "../../components/ui/card";
import { providerAction, useProvider } from "../../core/bridge";
import { cn } from "../../core/cn";
import { useT } from "../../core/i18n";
import { useAllModules } from "../../core/plugins/modules";
import { readSetting, setSetting } from "../../core/settings";
import {
	comboOf,
	modifiersOf,
	moduleShortcutId,
	SHORTCUTS_PROVIDER,
	type ShortcutId,
	type ShortcutsState,
	shortcutSetting,
	shortcutStateIds,
	showKeys,
} from "../../core/shortcuts";
import type { IslandModule } from "../../core/types";

/**
 * Serialized ref-counted pause/resume so switching directly from one
 * ShortcutRow to another never lets an unmounting row's "resume" race ahead
 * of or overwrite the newly focused row's "pause".
 */
let pauseDepth = 0;
let pauseChain: Promise<unknown> = Promise.resolve();

function setShortcutPaused(paused: boolean) {
	if (paused) {
		pauseDepth++;
		if (pauseDepth === 1) {
			pauseChain = pauseChain.then(() => providerAction(SHORTCUTS_PROVIDER, "pause")).catch(() => {});
		}
	} else {
		pauseDepth = Math.max(0, pauseDepth - 1);
		if (pauseDepth === 0) {
			pauseChain = pauseChain.then(() => providerAction(SHORTCUTS_PROVIDER, "resume")).catch(() => {});
		}
	}
}

/**
 * A global shortcut: click, then press the new combination (Esc cancels).
 * `label` names the action (a module's own page leaves the generic one);
 * `hint` turns off the "works from anywhere" line where the page says it once.
 */
export function ShortcutRow({
	id,
	values,
	label: actionLabel,
	icon,
	hint = true,
	disabled = false,
}: {
	id: ShortcutId;
	values: Record<string, unknown>;
	label?: string;
	icon?: ReactNode;
	hint?: boolean;
	disabled?: boolean;
}) {
	const t = useT();
	const modules = useAllModules();
	const def = shortcutSetting(id);
	const shortcutsState = useProvider<ShortcutsState>(SHORTCUTS_PROVIDER);
	const status = shortcutsState?.[id];
	const chosen = readSetting(values, def);
	const [recording, setRecording] = useState(false);
	const [held, setHeld] = useState<string[]>([]);
	const [error, setError] = useState<string | null>(null);
	const latestRef = useRef({ def, values, t, modules, shortcutsState });
	latestRef.current = { def, values, t, modules, shortcutsState };

	useEffect(() => {
		if (disabled && recording) setRecording(false);
	}, [disabled, recording]);

	useEffect(() => {
		if (!recording || disabled) return;
		// The current combination would fire instead of reaching this window.
		setShortcutPaused(true);
		const stop = () => setRecording(false);
		const onKey = (e: KeyboardEvent) => {
			e.preventDefault();
			e.stopPropagation();
			if (e.type === "keyup") return setHeld(modifiersOf(e));
			if (e.code === "Escape" && !modifiersOf(e).length) return stop();
			const combo = comboOf(e);
			if (!combo) return setHeld(modifiersOf(e));
			const {
				def: curDef,
				values: curValues,
				t: curT,
				modules: curModules,
				shortcutsState: curState,
			} = latestRef.current;
			const other = shortcutStateIds(curValues).find((o) => {
				if (o === id) return false;
				const oDef = shortcutSetting(o);
				const oChosen = readSetting(curValues, oDef);
				if (oChosen !== null) return oChosen === combo;
				const activeKeys = curState?.[o]?.keys;
				return activeKeys === combo || oDef.fallback === combo;
			});
			if (other)
				setError(
					curT("shortcuts.duplicate", {
						keys: showKeys(combo),
						action: actionName(other, curModules, curT),
					}),
				);
			else {
				setError(null);
				setSetting(curDef, combo);
			}
			stop();
		};
		window.addEventListener("keydown", onKey, true);
		window.addEventListener("keyup", onKey, true);
		window.addEventListener("blur", stop);
		return () => {
			window.removeEventListener("keydown", onKey, true);
			window.removeEventListener("keyup", onKey, true);
			window.removeEventListener("blur", stop);
			setHeld([]);
			setShortcutPaused(false);
		};
	}, [recording, id, disabled]);

	const keys = chosen ?? (def.fallback || null);
	const label = recording
		? held.length
			? `${showKeys(held.join("+"))}+…`
			: t("shortcuts.press")
		: keys
			? showKeys(status?.keys && chosen === null ? status.keys : keys)
			: t("shortcuts.off");
	const taken = !recording && status?.taken;
	// Opt-in shortcuts have no default to go back to: off is their reset.
	const hasDefault = !!def.fallback;

	return (
		<Row
			label={
				icon ? (
					<span className="flex items-center gap-2.5">
						<span className="grid w-4.5 flex-none place-items-center text-text-dim">{icon}</span>
						{actionLabel ?? t("shortcuts.label")}
					</span>
				) : (
					(actionLabel ?? t("shortcuts.label"))
				)
			}
			desc={error ?? (taken ? t("shortcuts.taken", { keys: showKeys(taken) }) : hint ? t("shortcuts.desc") : undefined)}
			descTone={error || taken ? "error" : undefined}
			disabled={disabled}
		>
			<div className="flex flex-none items-center gap-2">
				{hasDefault && chosen !== null && (
					<button
						type="button"
						disabled={disabled}
						className="text-[12px] font-semibold text-text-faint hover:text-text disabled:cursor-not-allowed"
						onClick={() => setSetting(def, null)}
					>
						{t("shortcuts.reset")}
					</button>
				)}
				<button
					type="button"
					disabled={disabled}
					className={cn(
						"h-8 min-w-30 rounded-[10px] bg-white/8 px-3 font-[Cascadia_Code,Consolas,monospace] text-[12px] text-text shadow-[inset_0_0_0_1px_var(--hairline)] disabled:cursor-not-allowed",
						!keys && "text-text-faint",
						recording && "text-[#d97757] shadow-[inset_0_0_0_1.5px_#d97757]",
					)}
					onClick={() => {
						if (disabled) return;
						setError(null);
						setRecording((r) => !r);
					}}
				>
					{label}
				</button>
				{/* Hidden, not removed: the key buttons stay lined up row to row. */}
				<IconButton
					size="sm"
					tone="danger"
					disabled={disabled}
					title={t("shortcuts.disable")}
					className={cn((!keys || recording) && "invisible")}
					onClick={() => setSetting(def, hasDefault ? "" : null)}
				>
					<XIcon size={10} />
				</IconButton>
			</div>
		</Row>
	);
}

/** What a shortcut opens, for the "already opens …" message. */
function actionName(id: ShortcutId, modules: IslandModule[], t: ReturnType<typeof useT>) {
	const module = modules.find((m) => moduleShortcutId(m) === id);
	return module ? t(module.title) : t(shortcutSetting(id).label);
}
