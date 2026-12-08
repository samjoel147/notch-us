import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setPlugins } from "../../core/plugins/store";
import type { PluginInfo } from "../../core/plugins/types";
import { allowsHost, allowsPath, validateOpenUrl } from "./plugins";

function makePlugin(id: string, granted: string[]): PluginInfo {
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
			shortcuts: [],
			permissions: granted,
		},
		granted,
		messages: {},
		problem: null,
		error: null,
	};
}

describe("mock plugin permission checks", () => {
	beforeEach(() => {
		setPlugins([
			makePlugin("net-test", [
				"network:api.github.com",
				"network:*.example.com",
				"network:weather.dev:8443",
				"fs:read:$HOME/notes/*",
				"fs:read:$HOME/.config/app/**",
				"fs:read:$HOME/todo.txt",
				"open-url",
			]),
			makePlugin("restricted", []),
		]);
	});

	afterEach(() => {
		setPlugins([]);
	});

	test("allowsHost matches exact hosts, wildcard subdomains, and explicit ports", () => {
		expect(allowsHost("net-test", new URL("https://api.github.com/repos"))).toBe(true);
		expect(allowsHost("net-test", new URL("https://example.com/a"))).toBe(true);
		expect(allowsHost("net-test", new URL("https://sub.example.com/a"))).toBe(true);
		expect(allowsHost("net-test", new URL("https://badexample.com/a"))).toBe(false);
		expect(allowsHost("net-test", new URL("https://weather.dev:8443/v1"))).toBe(true);
		expect(allowsHost("net-test", new URL("https://weather.dev/v1"))).toBe(false);
	});

	test("allowsPath enforces exact, single-level, recursive globs, and blocks traversal", () => {
		expect(allowsPath("net-test", "$HOME/todo.txt")).toBe(true);
		expect(allowsPath("net-test", "$HOME/todo.txt.bak")).toBe(false);
		expect(allowsPath("net-test", "$HOME/notes/today.md")).toBe(true);
		expect(allowsPath("net-test", "$HOME/notes/sub/today.md")).toBe(false);
		expect(allowsPath("net-test", "$HOME/.config/app/deep/cfg.json")).toBe(true);
		expect(allowsPath("net-test", "$HOME/.config/app/../secret")).toBe(false);
	});

	test("validateOpenUrl enforces open-url permission and https scheme", () => {
		expect(() => validateOpenUrl("restricted", "https://example.com")).toThrow("open-url");
		expect(() => validateOpenUrl("net-test", "http://example.com")).toThrow("only https links");
		expect(() => validateOpenUrl("net-test", "javascript:alert(1)")).toThrow("only https links");
		expect(validateOpenUrl("net-test", "https://example.com/docs").href).toBe("https://example.com/docs");
	});
});
