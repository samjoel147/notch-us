import { afterEach, describe, expect, test } from "bun:test";
import { setPlugins } from "./plugins/store";
import type { PluginInfo } from "./plugins/types";
import { shortcutSetting, shortcutStateIds } from "./shortcuts";

function makePlugin(id: string, opts: { problem?: PluginInfo["problem"]; shortcuts?: string[] } = {}): PluginInfo {
	return {
		id,
		version: "1.0.0",
		source: "local",
		dev: false,
		devPath: null,
		installedAt: 0,
		manifest: {
			id,
			name: id,
			version: "1.0.0",
			sdk: "1",
			modules: [],
			settings: [],
			shortcuts: (opts.shortcuts ?? ["toggle"]).map((s) => ({ id: s, label: s, default: "Ctrl+Alt+P" })),
			permissions: [],
		},
		granted: [],
		messages: {},
		problem: opts.problem ?? null,
		error: null,
	};
}

describe("shortcuts", () => {
	afterEach(() => {
		setPlugins([]);
	});

	test("mute built-in shortcut defaults to Ctrl+Alt+M rather than Ctrl+M", () => {
		expect(shortcutSetting("mute").fallback).toBe("Ctrl+Alt+M");
	});

	test("shortcutStateIds includes built-ins and enabled plugins while excluding disabled/broken plugins", () => {
		setPlugins([
			makePlugin("enabled-one", { shortcuts: ["toggle", "reset"] }),
			makePlugin("disabled-one", { shortcuts: ["ping"] }),
			makePlugin("broken-one", { problem: "invalid", shortcuts: ["broken"] }),
		]);

		const ids = shortcutStateIds({
			"plugin.enabled-one.enabled": true,
			"plugin.disabled-one.enabled": false,
			"shortcut.module.music": "Ctrl+Alt+M",
		});

		expect(ids).toContain("ask");
		expect(ids).toContain("find");
		expect(ids).toContain("mute");
		expect(ids).toContain("module:music");
		expect(ids).toContain("plugin:enabled-one:toggle");
		expect(ids).toContain("plugin:enabled-one:reset");
		expect(ids).not.toContain("plugin:disabled-one:ping");
		expect(ids).not.toContain("plugin:broken-one:broken");
	});

	test("shortcutStateIds excludes disabled module shortcuts and non-runnable plugin module shortcuts", () => {
		setPlugins([
			makePlugin("enabled-one"),
			makePlugin("disabled-one"),
			makePlugin("broken-one", { problem: "tampered" }),
		]);

		const ids = shortcutStateIds({
			"plugin.enabled-one.enabled": true,
			"plugin.disabled-one.enabled": false,
			"module.music.enabled": false,
			"shortcut.module.music": "Ctrl+Alt+M",
			"shortcut.module.clipboard": "Ctrl+Alt+V",
			"shortcut.module.plugin:enabled-one:active": "Ctrl+Alt+1",
			"module.plugin:enabled-one:hidden.enabled": false,
			"shortcut.module.plugin:enabled-one:hidden": "Ctrl+Alt+2",
			"shortcut.module.plugin:disabled-one:panel": "Ctrl+Alt+3",
			"shortcut.module.plugin:broken-one:panel": "Ctrl+Alt+4",
			"shortcut.module.plugin:missing-one:panel": "Ctrl+Alt+5",
		});

		expect(ids).not.toContain("module:music");
		expect(ids).toContain("module:clipboard");
		expect(ids).toContain("module:plugin:enabled-one:active");
		expect(ids).not.toContain("module:plugin:enabled-one:hidden");
		expect(ids).not.toContain("module:plugin:disabled-one:panel");
		expect(ids).not.toContain("module:plugin:broken-one:panel");
		expect(ids).not.toContain("module:plugin:missing-one:panel");
	});
});
