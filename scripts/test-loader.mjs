import { existsSync, statSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { dirname, extname, resolve as resolvePath } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const BUN_TEST_URL = new URL("#bun-test", import.meta.url).href;
const EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".mjs"];
const INDEX_FILES = EXTENSIONS.map((ext) => `index${ext}`);
const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED_WORDS = new Set([
	"await",
	"break",
	"case",
	"catch",
	"class",
	"const",
	"continue",
	"debugger",
	"default",
	"delete",
	"do",
	"else",
	"enum",
	"export",
	"extends",
	"false",
	"finally",
	"for",
	"function",
	"if",
	"implements",
	"import",
	"in",
	"instanceof",
	"interface",
	"let",
	"new",
	"null",
	"package",
	"private",
	"protected",
	"public",
	"return",
	"static",
	"super",
	"switch",
	"this",
	"throw",
	"true",
	"try",
	"typeof",
	"var",
	"void",
	"while",
	"with",
	"yield",
]);

function buildCjsEsmFacade(filePath) {
	const mod = require(filePath);
	const lines = [
		'import { createRequire } from "node:module";',
		`const _require = createRequire(${JSON.stringify(import.meta.url)});`,
		`const _mod = _require(${JSON.stringify(filePath)});`,
		"export default _mod;",
	];

	if (mod !== null && (typeof mod === "object" || typeof mod === "function")) {
		const seen = new Set(["default"]);
		for (const key of Object.keys(mod)) {
			if (seen.has(key)) continue;
			seen.add(key);
			if (IDENTIFIER_RE.test(key) && !RESERVED_WORDS.has(key)) {
				lines.push(`export const ${key} = _mod[${JSON.stringify(key)}];`);
			}
		}
	}

	return lines.join("\n");
}

function isFile(filePath) {
	try {
		return existsSync(filePath) && statSync(filePath).isFile();
	} catch {
		return false;
	}
}

function resolveRelativeTs(specifier, parentUrl) {
	const parentDir = dirname(fileURLToPath(parentUrl));
	const base = resolvePath(parentDir, specifier);
	if (isFile(base)) return base;

	if (!extname(specifier)) {
		for (const ext of EXTENSIONS) {
			const candidate = `${base}${ext}`;
			if (isFile(candidate)) return candidate;
		}
		for (const idx of INDEX_FILES) {
			const candidate = resolvePath(base, idx);
			if (isFile(candidate)) return candidate;
		}
	}
	return null;
}

const BUN_TEST_SHIM = `
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it, test } from "node:test";

function createMock(impl) {
	let currentImpl = impl;
	const calls = [];
	const results = [];
	const fn = (...args) => {
		calls.push(args);
		if (!currentImpl) {
			results.push({ type: "return", value: undefined });
			return undefined;
		}
		try {
			const value = currentImpl(...args);
			results.push({ type: "return", value });
			return value;
		} catch (error) {
			results.push({ type: "throw", value: error });
			throw error;
		}
	};
	fn.mock = { calls, results };
	fn.mockImplementation = (next) => {
		currentImpl = next;
		return fn;
	};
	fn.mockReturnValue = (value) => {
		currentImpl = () => value;
		return fn;
	};
	fn.mockResolvedValue = (value) => {
		currentImpl = () => Promise.resolve(value);
		return fn;
	};
	fn.mockClear = () => {
		calls.length = 0;
		results.length = 0;
	};
	fn.mockReset = () => {
		fn.mockClear();
		currentImpl = undefined;
	};
	return fn;
}

export function mock(impl) {
	return createMock(impl);
}

export function spyOn(target, key) {
	const original = target[key];
	const spy = createMock(typeof original === "function" ? original.bind(target) : undefined);
	spy.mockRestore = () => {
		target[key] = original;
	};
	target[key] = spy;
	return spy;
}

function isPlainObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesSubset(actual, subset) {
	if (Object.is(actual, subset)) return true;
	if (typeof subset !== typeof actual || actual === null || subset === null) return false;
	if (Array.isArray(subset)) {
		if (!Array.isArray(actual) || actual.length !== subset.length) return false;
		return subset.every((item, i) => matchesSubset(actual[i], item));
	}
	if (isPlainObject(subset) && isPlainObject(actual)) {
		return Object.entries(subset).every(([k, v]) => k in actual && matchesSubset(actual[k], v));
	}
	return false;
}

function makeMatchers(actual, negated = false) {
	const check = (passed, message) => {
		if (negated ? passed : !passed) {
			assert.fail(message);
		}
	};

	const matchers = {
		get not() {
			return makeMatchers(actual, !negated);
		},
		get resolves() {
			return new Proxy(
				{},
				{
					get(_target, prop) {
						return async (...args) => {
							const value = await actual;
							return makeMatchers(value, negated)[prop](...args);
						};
					},
				},
			);
		},
		get rejects() {
			return new Proxy(
				{},
				{
					get(_target, prop) {
						return async (...args) => {
							let rejected;
							let didReject = false;
							try {
								await actual;
							} catch (err) {
								didReject = true;
								rejected = err;
							}
							if (!didReject) {
								assert.fail("Expected promise to reject, but it resolved");
							}
							if (prop === "toThrow") {
								return makeMatchers(() => {
									throw rejected;
								}, negated).toThrow(...args);
							}
							return makeMatchers(rejected, negated)[prop](...args);
						};
					},
				},
			);
		},
		toBe(expected) {
			if (negated) assert.notStrictEqual(actual, expected);
			else assert.strictEqual(actual, expected);
		},
		toEqual(expected) {
			if (negated) assert.notDeepStrictEqual(actual, expected);
			else assert.deepStrictEqual(actual, expected);
		},
		toStrictEqual(expected) {
			if (negated) assert.notDeepStrictEqual(actual, expected);
			else assert.deepStrictEqual(actual, expected);
		},
		toBeTruthy() {
			check(Boolean(actual), \`Expected \${String(actual)} \${negated ? "not " : ""}to be truthy\`);
		},
		toBeFalsy() {
			check(!actual, \`Expected \${String(actual)} \${negated ? "not " : ""}to be falsy\`);
		},
		toBeNull() {
			if (negated) assert.notStrictEqual(actual, null);
			else assert.strictEqual(actual, null);
		},
		toBeUndefined() {
			if (negated) assert.notStrictEqual(actual, undefined);
			else assert.strictEqual(actual, undefined);
		},
		toBeDefined() {
			if (negated) assert.strictEqual(actual, undefined);
			else assert.notStrictEqual(actual, undefined);
		},
		toBeNaN() {
			check(Number.isNaN(actual), \`Expected \${String(actual)} \${negated ? "not " : ""}to be NaN\`);
		},
		toBeGreaterThan(n) {
			check(actual > n, \`Expected \${actual} \${negated ? "not " : ""}to be > \${n}\`);
		},
		toBeGreaterThanOrEqual(n) {
			check(actual >= n, \`Expected \${actual} \${negated ? "not " : ""}to be >= \${n}\`);
		},
		toBeLessThan(n) {
			check(actual < n, \`Expected \${actual} \${negated ? "not " : ""}to be < \${n}\`);
		},
		toBeLessThanOrEqual(n) {
			check(actual <= n, \`Expected \${actual} \${negated ? "not " : ""}to be <= \${n}\`);
		},
		toBeCloseTo(n, digits = 2) {
			const diff = Math.abs(actual - n);
			const tol = 10 ** -digits / 2;
			check(diff < tol, \`Expected \${actual} \${negated ? "not " : ""}to be close to \${n}\`);
		},
		toContain(item) {
			let has = false;
			if (typeof actual === "string") has = actual.includes(String(item));
			else if (actual instanceof Set) has = actual.has(item);
			else if (Array.isArray(actual)) has = actual.includes(item);
			else if (actual && typeof actual[Symbol.iterator] === "function") has = [...actual].includes(item);
			check(has, \`Expected value \${negated ? "not " : ""}to contain \${String(item)}\`);
		},
		toHaveLength(len) {
			const actualLen = actual?.length;
			check(actualLen === len, \`Expected length \${actualLen} \${negated ? "not " : ""}to be \${len}\`);
		},
		toMatch(pattern) {
			const str = String(actual);
			const ok = pattern instanceof RegExp ? pattern.test(str) : str.includes(String(pattern));
			check(ok, \`Expected "\${str}" \${negated ? "not " : ""}to match \${String(pattern)}\`);
		},
		toMatchObject(subset) {
			check(matchesSubset(actual, subset), \`Expected object \${negated ? "not " : ""}to match subset\`);
		},
		toHaveBeenCalled() {
			const count = actual?.mock?.calls?.length ?? 0;
			check(count > 0, \`Expected mock \${negated ? "not " : ""}to have been called\`);
		},
		toHaveBeenCalledTimes(n) {
			const count = actual?.mock?.calls?.length ?? 0;
			check(count === n, \`Expected mock \${negated ? "not " : ""}to have been called \${n} times (got \${count})\`);
		},
		toHaveBeenCalledWith(...expectedArgs) {
			const calls = actual?.mock?.calls ?? [];
			const matched = calls.some((callArgs) => {
				try {
					assert.deepStrictEqual(callArgs, expectedArgs);
					return true;
				} catch {
					return false;
				}
			});
			check(matched, \`Expected mock \${negated ? "not " : ""}to have been called with matching args\`);
		},
		toThrow(expected) {
			let threw = false;
			let err;
			try {
				actual();
			} catch (e) {
				threw = true;
				err = e;
			}
			const message = err instanceof Error ? err.message : String(err);
			const matchesExpected = () => {
				if (typeof expected === "string") return message.includes(expected);
				if (expected instanceof RegExp) return expected.test(message);
				if (typeof expected === "function") return err instanceof expected;
				return false;
			};
			if (negated) {
				if (!threw) return;
				if (expected === undefined) {
					assert.fail(\`Expected function not to throw, but threw \${String(err)}\`);
				}
				if (matchesExpected()) {
					assert.fail(\`Expected function not to throw matching \${String(expected)}, but threw \${String(err)}\`);
				}
				return;
			}
			if (!threw) assert.fail("Expected function to throw");
			if (expected === undefined) return;
			if (typeof expected === "string") {
				assert.ok(message.includes(expected), \`Expected error "\${message}" to include "\${expected}"\`);
			} else if (expected instanceof RegExp) {
				assert.ok(expected.test(message), \`Expected error "\${message}" to match \${String(expected)}\`);
			} else if (typeof expected === "function") {
				assert.ok(err instanceof expected, \`Expected error to be instance of \${expected.name}\`);
			}
		},
	};
	return matchers;
}

export function expect(actual) {
	return makeMatchers(actual, false);
}

export { after as afterAll, afterEach, before as beforeAll, beforeEach, describe, it, test };
`;

registerHooks({
	resolve(specifier, context, nextResolve) {
		if (specifier === "bun:test") {
			return { shortCircuit: true, url: BUN_TEST_URL, format: "module" };
		}
		if (
			(specifier.startsWith("./") || specifier.startsWith("../")) &&
			context.parentURL &&
			context.parentURL.startsWith("file:") &&
			!context.conditions?.includes("require")
		) {
			const resolved = resolveRelativeTs(specifier, context.parentURL);
			if (resolved) {
				return nextResolve(pathToFileURL(resolved).href, context);
			}
		}
		return nextResolve(specifier, context);
	},
	load(url, context, nextLoad) {
		if (url === BUN_TEST_URL) {
			return { shortCircuit: true, format: "module", source: BUN_TEST_SHIM };
		}
		const loaded = nextLoad(url, context);
		if (
			loaded.format === "commonjs" &&
			context.conditions?.includes("import") &&
			!context.conditions?.includes("require") &&
			url.startsWith("file:")
		) {
			return {
				shortCircuit: true,
				format: "module",
				source: buildCjsEsmFacade(fileURLToPath(url)),
			};
		}
		return loaded;
	},
});
