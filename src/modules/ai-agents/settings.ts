import { readSetting, type SettingDef, setSetting, type Values } from "../../core/settings";

export const agentSettings = {
	/** Also read by the backend (`providers/claude/permissions.rs`). */
	approveInIsland: {
		key: "agents.approveInIsland",
		label: "agents.approveInIsland.label",
		description: "agents.approveInIsland.desc",
		default: true,
	},
	peekOnWaiting: {
		key: "agents.peekOnWaiting",
		label: "agents.peekOnWaiting.label",
		description: "agents.peekOnWaiting.desc",
		default: true,
	},
	peekOnDone: {
		key: "agents.peekOnDone",
		label: "agents.peekOnDone.label",
		default: false,
	},
	peekOnLimitsReset: {
		key: "agents.peekOnLimitsReset",
		label: "agents.peekOnLimitsReset.label",
		description: "agents.peekOnLimitsReset.desc",
		default: true,
	},
	pulseAnimation: {
		key: "agents.pulseAnimation",
		label: "agents.pulseAnimation.label",
		description: "agents.pulseAnimation.desc",
		default: true,
	},
	completionAlert: {
		key: "agents.completionAlert",
		label: "agents.completionAlert.label",
		description: "agents.completionAlert.desc",
		default: true,
	},
} satisfies Record<string, SettingDef>;

const LEGACY_PEEK_KEYS: [SettingDef<boolean>, string][] = [
	[agentSettings.peekOnWaiting, "agents.peekOnWaiting.label"],
	[agentSettings.peekOnDone, "agents.peekOnDone.label"],
	[agentSettings.peekOnLimitsReset, "agents.peekOnLimitsReset.label"],
];

/** Reads an agent setting with fallback to legacy `.label` keys saved by older versions. */
export function readAgentSetting(values: Values, def: SettingDef<boolean>): boolean {
	if (def.key in values) return readSetting(values, def);
	const legacy = LEGACY_PEEK_KEYS.find(([d]) => d.key === def.key)?.[1];
	if (legacy && typeof values[legacy] === "boolean") {
		return values[legacy] as boolean;
	}
	return def.default;
}

/** Migrates any persisted legacy `.label` agent keys into their canonical keys. */
export function migrateLegacyAgentSettings(values: Values): void {
	for (const [def, legacyKey] of LEGACY_PEEK_KEYS) {
		if (!(def.key in values) && typeof values[legacyKey] === "boolean") {
			setSetting(def, values[legacyKey] as boolean);
		}
	}
}

/**
 * Sounds for a session that finished or asks for permission, with the audio
 * file to play (`null`: the one shipped with the app). Read by the backend
 * (`providers/claude/sounds.rs`); shown in `ClaudeSettings`.
 */
export const claudeSounds = {
	done: {
		enabled: { key: "agents.soundDone", label: "claude.sound.done", default: false } as SettingDef,
		file: { key: "agents.soundDoneFile", label: "claude.sound.done", default: null } as SettingDef<string | null>,
	},
	permission: {
		enabled: { key: "agents.soundPermission", label: "claude.sound.permission", default: false } as SettingDef,
		file: { key: "agents.soundPermissionFile", label: "claude.sound.permission", default: null } as SettingDef<
			string | null
		>,
	},
};
