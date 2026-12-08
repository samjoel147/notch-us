import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");
const ROOTS = ["src", "packages"];
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "target"]);

function collectTests(dir, out = []) {
	if (!existsSync(dir)) return out;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (SKIP_DIRS.has(entry.name)) continue;
		const full = join(dir, entry.name);
		if (entry.isDirectory()) collectTests(full, out);
		else if (entry.isFile() && entry.name.endsWith(".test.ts")) out.push(full);
	}
	return out;
}

const files = ROOTS.flatMap((dir) => collectTests(resolve(ROOT, dir))).sort();
if (files.length === 0) {
	console.error("No *.test.ts files found under src/ or packages/.");
	process.exit(1);
}

const loaderUrl = pathToFileURL(resolve(import.meta.dirname, "test-loader.mjs")).href;
const result = spawnSync(process.execPath, ["--import", loaderUrl, "--test", ...files], {
	cwd: ROOT,
	stdio: "inherit",
});

if (result.error) {
	console.error(result.error);
	process.exit(1);
}

process.exit(result.status ?? 1);
