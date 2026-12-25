#!/usr/bin/env node
/**
 * selftest.mjs — the harness tests itself.
 *
 * A skill that installs a test harness must be testable in the same way it
 * preaches: fixtures, real execution, no false greens. This script builds
 * throwaway plugin repos, runs `harness.mjs` against them, and asserts both the
 * files produced and the behaviour of the generated harness.
 *
 *   node scripts/selftest.mjs                 structure + upgrade + gate checks
 *   node scripts/selftest.mjs --deps <dir>     also EXECUTE the generated unit
 *                                             runner (needs a node_modules with
 *                                             esbuild; pass one to make it real)
 *   node scripts/selftest.mjs --keep           keep the fixture directory
 *
 * Exit codes: 0 all passed, 1 a test failed, 2 the selftest could not run.
 * Checks that cannot run are reported as SKIP and never counted as a pass.
 */
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HARNESS = path.join(SKILL_DIR, "scripts", "harness.mjs");

const argv = process.argv.slice(2);
const KEEP = argv.includes("--keep");
const depsIndex = argv.indexOf("--deps");
const DEPS = depsIndex >= 0 ? path.resolve(argv[depsIndex + 1]) : null;

const results = [];
let currentGroup = "";

function group(name) {
	currentGroup = name;
	console.log(`\n${name}`);
}

async function test(name, fn) {
	const label = currentGroup ? `${currentGroup} › ${name}` : name;
	try {
		await fn();
		results.push({ label, status: "pass" });
		console.log(`  \u2713 ${name}`);
	} catch (error) {
		results.push({ label, status: "fail", error });
		console.log(`  \u2717 ${name}\n      ${String(error.message).split("\n").join("\n      ")}`);
	}
}

function skip(name, why) {
	results.push({ label: `${currentGroup} › ${name}`, status: "skip" });
	console.log(`  \u2013 ${name} (skip: ${why})`);
}

function assert(condition, message) {
	if (!condition) throw new Error(message);
}

function equal(actual, expected, message) {
	if (actual !== expected) throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function run(args, { cwd, env = {} } = {}) {
	const result = spawnSync(process.execPath, [HARNESS, ...args], {
		cwd,
		encoding: "utf8",
		env: { ...process.env, ...env },
	});
	return { code: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function runJson(args, options) {
	const out = run([...args, "--json"], options);
	let json = null;
	try {
		json = JSON.parse(out.stdout);
	} catch {
		throw new Error(`expected JSON from "harness ${args.join(" ")}"\n--- stdout ---\n${out.stdout}\n--- stderr ---\n${out.stderr}`);
	}
	return { ...out, json };
}

const exists = (p) => stat(p).then(() => true, () => false);

// --- fixtures -------------------------------------------------------------

const MANIFEST = {
	id: "sample-plugin",
	name: "Sample Plugin",
	version: "1.2.3",
	minAppVersion: "1.5.0",
	description: "Fixture plugin for the harness selftest.",
	author: "selftest",
	isDesktopOnly: false,
};

const MAIN_TS = `import { App, Notice, Plugin, PluginSettingTab, Setting } from "obsidian";

export default class SamplePlugin extends Plugin {
	async onload() {
		this.addCommand({ id: "open", name: "Open sample modal", callback: () => new Notice("hello") });
		this.addSettingTab(new SampleSettingsTab(this.app, this));
	}
}

class SampleSettingsTab extends PluginSettingTab {
	display() {
		new Setting(this.containerEl).setName("Sample").setDesc("Fixture setting");
	}
}
`;

async function makeRepo(kind, baseDir) {
	const dir = path.join(baseDir, kind);
	await mkdir(path.join(dir, "src"), { recursive: true });
	await writeFile(path.join(dir, "manifest.json"), JSON.stringify(MANIFEST, null, 2) + "\n");
	await writeFile(path.join(dir, "versions.json"), JSON.stringify({ "1.2.3": "1.5.0" }, null, 2) + "\n");
	await writeFile(path.join(dir, "src", "main.ts"), MAIN_TS);
	const pkg = {
		name: "sample-plugin",
		version: "0.0.0",
		main: "main.js",
		scripts: { build: "node esbuild.config.mjs", "build:dev": "node esbuild.config.mjs dev" },
		devDependencies: { esbuild: "^0.28.1", obsidian: "1.11.4", typescript: "^5.9.2" },
	};
	await writeFile(path.join(dir, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
	await writeFile(
		path.join(dir, "esbuild.config.mjs"),
		"// fixture bundler\nexport const outfile = \"build/main.js\";\n",
	);
	if (kind === "partial") {
		// An older managed runner, plus a hand-written AGENTS.md, plus a mock the
		// developer has already extended: all three must survive an upgrade.
		await mkdir(path.join(dir, "scripts"), { recursive: true });
		await mkdir(path.join(dir, "tests", "unit"), { recursive: true });
		await mkdir(path.join(dir, "tests", "mocks"), { recursive: true });
		await writeFile(
			path.join(dir, "scripts", "run-unit-tests.mjs"),
			"// @odh:template scripts/run-unit-tests.mjs v0\n// old runner from a previous harness version\nprocess.exit(0);\n",
		);
		await writeFile(
			path.join(dir, "tests", "mocks", "obsidian.ts"),
			"// local mock, extended by the developer\nexport const custom = true;\n",
		);
		await writeFile(path.join(dir, "tests", "unit", "existing.test.ts"), "// existing test\nexport {};\n");
		await writeFile(
			path.join(dir, "AGENTS.md"),
			"# Agent guidelines\n\nCustom repo-specific rules live here.\n\n## Build\n\nRun `npm run build`.\n",
		);
	}
	return dir;
}

async function linkDeps(repo) {
	if (!DEPS) return false;
	const target = path.join(repo, "node_modules");
	await rm(target, { recursive: true, force: true });
	const hasEsbuild = await stat(path.join(DEPS, "esbuild")).then(
		() => true,
		() => false,
	);
	if (!hasEsbuild) return false;
	// Symlink the tree: Node resolves through it, so the generated runner finds
	// a real esbuild without any install and without copying 600 packages.
	const { symlink } = await import("node:fs/promises");
	await symlink(DEPS, target, "dir").catch(() => {});
	return true;
}

// --- checks ---------------------------------------------------------------

const workdir = await mkdtemp(path.join(os.tmpdir(), `odh-selftest-${process.pid}-`));

try {
	const bare = await makeRepo("bare", workdir);
	const partial = await makeRepo("partial", workdir);

	group("detect");

	await test("recognises an Obsidian plugin", async () => {
		const { json } = runJson(["detect"], { cwd: bare });
		equal(json.isPlugin, true, "isPlugin");
		equal(json.plugin.id, "sample-plugin", "plugin id");
		equal(json.build.artifactDir, "build", "artifact dir from esbuild config");
		equal(json.build.script, "build", "prefers the one-shot build over the watch build");
	});

	await test("reports an absent harness as mode=init", async () => {
		const { json } = runJson(["detect"], { cwd: bare });
		equal(json.harness.present, false, "harness.present");
		equal(json.harness.mode, "init", "mode");
	});

	await test("refuses to treat a non-plugin directory as a plugin", async () => {
		const empty = path.join(workdir, "empty");
		await mkdir(empty, { recursive: true });
		const { json } = runJson(["detect"], { cwd: empty });
		equal(json.isPlugin, false, "isPlugin");
		const audit = run(["audit"], { cwd: empty });
		equal(audit.code, 1, "audit exit code on a non-plugin");
	});

	group("audit");

	await test("fails with named gaps on a bare plugin", async () => {
		const out = runJson(["audit"], { cwd: bare });
		equal(out.code, 1, "audit exit code");
		assert(out.json.gaps.includes("unit runner"), `gaps: ${out.json.gaps.join(", ")}`);
		assert(out.json.gaps.includes("obsidian mock"), "mock gap reported");
		assert(out.json.gaps.includes("AGENTS.md testing policy"), "agents gap reported");
		assert(out.json.warnings.includes("e2e runner"), "e2e reported as optional gap");
	});

	group("init");

	await test("dry run writes nothing", async () => {
		const out = run(["init"], { cwd: bare });
		equal(out.code, 0, "dry-run exit code");
		assert(out.stdout.includes("dry run"), "dry-run notice printed");
		assert(!(await exists(path.join(bare, "scripts", "run-unit-tests.mjs"))), "runner must not be written on a dry run");
		assert(!(await exists(path.join(bare, ".obsidian-dev-harness.json"))), "state file must not be written on a dry run");
	});

	await test("apply installs every piece", async () => {
		const out = run(["init", "--apply"], { cwd: bare });
		equal(out.code, 0, `init --apply exit code\n${out.stdout}\n${out.stderr}`);
		for (const file of [
			"scripts/run-unit-tests.mjs",
			"tests/mocks/obsidian.ts",
			"tests/unit/harness.test.ts",
			"tests/e2e/run-obsidian-cli.mjs",
			"scripts/check-pr-tests.mjs",
			".obsidian-dev-harness.json",
			"AGENTS.md",
			"CONTRIBUTING.md",
			"docs/README.md",
		]) {
			assert(await exists(path.join(bare, file)), `missing ${file}`);
		}
	});

	await test("wires package.json scripts without touching existing ones", async () => {
		const pkg = JSON.parse(await readFile(path.join(bare, "package.json"), "utf8"));
		equal(pkg.scripts["test:unit"], "node scripts/run-unit-tests.mjs", "test:unit");
		equal(pkg.scripts.test, "npm run test:unit", "test");
		equal(pkg.scripts["test:e2e"], "node tests/e2e/run-obsidian-cli.mjs", "test:e2e");
		equal(pkg.scripts.build, "node esbuild.config.mjs", "existing build script preserved");
		equal(pkg.version, "0.0.0", "package version untouched");
	});

	await test("records a state file with detected configuration", async () => {
		const state = JSON.parse(await readFile(path.join(bare, ".obsidian-dev-harness.json"), "utf8"));
		equal(state.plugin.id, "sample-plugin", "state plugin id");
		equal(state.build.script, "build", "state build script (one-shot, not the watch build)");
		equal(state.e2e.vaultMode, "persistent", "default vault mode keeps the dev vault");
		assert(typeof state.harnessVersion === "string", "harnessVersion recorded");
	});

	await test("adds managed block markers to AGENTS.md", async () => {
		const text = await readFile(path.join(bare, "AGENTS.md"), "utf8");
		assert(text.includes("<!-- odh:begin testing v"), "begin marker");
		assert(text.includes("<!-- odh:end testing -->"), "end marker");
		assert(text.includes("Test-driven development"), "policy text present");
		assert(text.includes("Specification and approval gates"), "gate policy present");
		assert(text.includes("Gate 1"), "spec gate named");
		assert(text.includes("Gate 2"), "key-test gate named");
		assert(text.includes("harness:record"), "record command named");
		assert(text.includes("`spec` record"), "spec record named");
		// The writing anchor is policy, not decoration: without the skill name and
		// its source an agent in this repo cannot find or install it.
		assert(text.includes("writing-clearly-and-concisely"), "writing skill anchored");
		assert(text.includes("obra/the-elements-of-style"), "writing skill source named");
		assert(text.includes("locale key parity"), "translation guard policy present");
	});

	await test("is idempotent: a second apply does nothing", async () => {
		const out = run(["init", "--apply"], { cwd: bare });
		equal(out.code, 0, "second apply exit code");
		assert(out.stdout.includes("nothing to do"), `expected no-op, got:\n${out.stdout}`);
		const backups = (await readdir(path.join(bare, "scripts"))).filter((f) => f.endsWith(".odh-bak"));
		equal(backups.length, 0, "no backup files on a no-op run");
	});

	await test("audit passes once the harness is installed", async () => {
		const out = runJson(["audit"], { cwd: bare });
		equal(out.code, 0, `audit exit code\n${out.stdout}`);
		equal(out.json.ok, true, "audit ok");
		assert(!out.json.gaps.length, `unexpected gaps: ${out.json.gaps.join(", ")}`);
	});

	group("upgrade");

	await test("detects an outdated managed file", async () => {
		const out = runJson(["detect"], { cwd: partial });
		equal(out.json.harness.mode, "upgrade", "mode");
		assert(out.json.harness.outdated.includes("scripts/run-unit-tests.mjs"), "outdated runner listed");
	});

	await test("upgrades the managed file and keeps a backup", async () => {
		const out = run(["upgrade", "--apply"], { cwd: partial });
		equal(out.code, 0, `upgrade exit code\n${out.stdout}\n${out.stderr}`);
		const runner = await readFile(path.join(partial, "scripts", "run-unit-tests.mjs"), "utf8");
		assert(/@odh:template scripts\/run-unit-tests\.mjs v3/.test(runner), "runner replaced with v3");
		const backups = await readdir(path.join(partial, ".odh", "backup")).catch(() => []);
		assert(
			backups.some((name) => name.startsWith("run-unit-tests.mjs.")),
			`backup of the replaced file under .odh/backup (found: ${backups.join(", ") || "none"})`,
		);
		assert(
			!(await exists(path.join(partial, "scripts", "run-unit-tests.mjs.odh-bak"))),
			"no litter beside the file",
		);
	});

	await test("never overwrites a developer-owned mock or test", async () => {
		const mock = await readFile(path.join(partial, "tests", "mocks", "obsidian.ts"), "utf8");
		assert(mock.includes("extended by the developer"), "local mock must survive");
		const existing = await readFile(path.join(partial, "tests", "unit", "existing.test.ts"), "utf8");
		equal(existing, "// existing test\nexport {};\n", "existing test untouched");
	});

	await test("appends the policy block without losing existing AGENTS.md content", async () => {
		const text = await readFile(path.join(partial, "AGENTS.md"), "utf8");
		assert(text.includes("Custom repo-specific rules live here."), "hand-written section preserved");
		assert(text.includes("<!-- odh:begin testing v"), "managed block appended");
	});

	await test("refreshing the block twice does not duplicate it", async () => {
		await writeFile(path.join(partial, "AGENTS.md"), (await readFile(path.join(partial, "AGENTS.md"), "utf8")).replace("odh:begin testing v1", "odh:begin testing v0"));
		run(["upgrade", "--apply"], { cwd: partial });
		const text = await readFile(path.join(partial, "AGENTS.md"), "utf8");
		equal((text.match(/odh:begin testing/g) ?? []).length, 1, "exactly one managed block");
		assert(text.includes("Custom repo-specific rules live here."), "content still preserved");
	});

	group("generated harness executes");

	const ready = await linkDeps(bare);
	if (ready) {
		await test("generated unit runner runs the fixture tests green", async () => {
			const result = spawnSync(process.execPath, ["scripts/run-unit-tests.mjs"], { cwd: bare, encoding: "utf8" });
			assert(result.status === 0, `runner exited ${result.status}\n${result.stdout}\n${result.stderr}`);
			assert(/ℹ pass [1-9]/.test(result.stdout), `no passing tests in output:\n${result.stdout}`);
		});

		await test("generated unit runner reports red instead of a false green", async () => {
			await writeFile(
				path.join(bare, "tests", "unit", "zz-failing.test.ts"),
				'import { test } from "node:test";\nimport { strict as assert } from "node:assert";\ntest("deliberate failure", () => { assert.equal(1, 2, "boom"); });\n',
			);
			const result = spawnSync(process.execPath, ["scripts/run-unit-tests.mjs"], { cwd: bare, encoding: "utf8" });
			assert(result.status !== 0, "a failing test must make the runner exit non-zero");
			await rm(path.join(bare, "tests", "unit", "zz-failing.test.ts"), { force: true });
		});

		await test("filename filter matches raw test paths", async () => {
			const settings = path.join(bare, "tests", "unit", "settings.test.ts");
			await writeFile(
				settings,
				'import { test } from "node:test";\nimport { strict as assert } from "node:assert";\ntest("settings filter", () => { assert.equal(1, 1); });\n',
			);
			try {
				const result = spawnSync(process.execPath, ["scripts/run-unit-tests.mjs", "--filter", "settings"], { cwd: bare, encoding: "utf8" });
				equal(result.status, 0, `text filter must run the matching file\n${result.stdout}\n${result.stderr}`);
				assert(result.stdout.includes("settings filter"), "the matching test ran");
				assert(!result.stdout.includes("requestUrl dispatches"), "non-matching tests did not run");
			} finally {
				await rm(settings, { force: true });
			}
		});

		await test("colliding test paths execute as distinct bundles", async () => {
			const nested = path.join(bare, "tests", "unit", "group");
			await mkdir(nested, { recursive: true });
			try {
				await writeFile(
					path.join(nested, "example.test.ts"),
					'import { test } from "node:test";\nimport { strict as assert } from "node:assert";\ntest("colliding failure", () => { assert.equal(1, 2); });\n',
				);
				await writeFile(
					path.join(bare, "tests", "unit", "group-example.test.ts"),
					'import { test } from "node:test";\ntest("colliding replacement", () => {});\n',
				);
				const result = spawnSync(process.execPath, ["scripts/run-unit-tests.mjs"], { cwd: bare, encoding: "utf8" });
				assert(result.status !== 0, "a suite overwritten by a colliding bundle path must not disappear");
				assert((result.stdout + result.stderr).includes("colliding failure"), "both colliding paths executed");
			} finally {
				await rm(nested, { recursive: true, force: true });
				await rm(path.join(bare, "tests", "unit", "group-example.test.ts"), { force: true });
			}
		});

		await test("test-like text does not count as a registered test", async () => {
			const testlike = path.join(bare, "tests", "unit", "zz-testlike.test.ts");
			await writeFile(testlike, 'import "node:test";\nconsole.log(/x/.test("x"));\n');
			try {
				const result = spawnSync(process.execPath, ["scripts/run-unit-tests.mjs"], { cwd: bare, encoding: "utf8" });
				assert(result.status !== 0, "a file with no test registrations must exit non-zero");
				assert(/registers no tests/.test(result.stdout + result.stderr), "explains the empty suite");
			} finally {
				await rm(testlike, { force: true });
			}
		});

		await test("a test file that registers no tests fails loudly", async () => {
			// esbuild drops an unused TS import, so this file bundles to nothing
			// and `node --test` would report it as a passing file. That is a
			// false green; the runner must refuse it.
			await writeFile(path.join(bare, "tests", "unit", "zz-empty.test.ts"), 'import { nope } from "../does-not-exist";\n');
			const result = spawnSync(process.execPath, ["scripts/run-unit-tests.mjs"], { cwd: bare, encoding: "utf8" });
			assert(result.status !== 0, "a bundle with no tests must exit non-zero");
			assert(/registers no tests/.test(result.stderr + result.stdout), "explains the empty bundle");
			await rm(path.join(bare, "tests", "unit", "zz-empty.test.ts"), { force: true });
		});

		await test("an unresolvable import fails loudly", async () => {
			await writeFile(
				path.join(bare, "tests", "unit", "zz-broken.test.ts"),
				'import { test } from "node:test";\nimport { helper } from "../missing-module";\ntest("uses the helper", () => { helper(); });\n',
			);
			const result = spawnSync(process.execPath, ["scripts/run-unit-tests.mjs"], { cwd: bare, encoding: "utf8" });
			assert(result.status !== 0, "a bundle error must exit non-zero");
			assert(/BUNDLE FAILED/.test(result.stderr + result.stdout), "bundle error surfaced");
			await rm(path.join(bare, "tests", "unit", "zz-broken.test.ts"), { force: true });
		});
	} else {
		skip("generated unit runner runs the fixture tests green", "no --deps with esbuild");
		skip("generated unit runner reports red instead of a false green", "no --deps with esbuild");
		skip("filename filter matches raw test paths", "no --deps with esbuild");
		skip("colliding test paths execute as distinct bundles", "no --deps with esbuild");
		skip("test-like text does not count as a registered test", "no --deps with esbuild");
		skip("a test file that registers no tests fails loudly", "no --deps with esbuild");
		skip("an unresolvable import fails loudly", "no --deps with esbuild");
	}

	group("generated files are structurally sound");

	for (const file of ["scripts/run-unit-tests.mjs", "tests/e2e/run-obsidian-cli.mjs", "scripts/check-pr-tests.mjs"]) {
		await test(`${file} parses as ESM`, async () => {
			const result = spawnSync(process.execPath, ["--check", path.join(bare, file)], { encoding: "utf8" });
			equal(result.status, 0, `${file} failed to parse: ${result.stderr}`);
		});
	}

	await test("e2e runner carries the vault guards", async () => {
		const text = await readFile(path.join(bare, "tests", "e2e", "run-obsidian-cli.mjs"), "utf8");
		assert(text.includes("refusing to touch unexpected vault"), "vault name guard");
		assert(text.includes("odh-test-vault.json"), "marker guard");
		assert(text.includes("dev:errors"), "error capture");
		assert(/\[\(ERROR\|WARN/.test(text) || text.includes("ERROR|WARN"), "console level parsing");
	});

	await test("unit runner aliases the obsidian mock", async () => {
		const text = await readFile(path.join(bare, "scripts", "run-unit-tests.mjs"), "utf8");
		assert(text.includes("alias: { obsidian: mockPath }"), "alias present");
		assert(text.includes("--test"), "node:test runner used");
	});

	await test("create-once test files remain contributor-editable", async () => {
		const text = await readFile(path.join(bare, "CONTRIBUTING.md"), "utf8");
		assert(/create-once/i.test(text), "create-once ownership is explained");
		assert(text.includes("`tests/mocks/obsidian.ts`"), "the create-once mock is named");
		assert(text.includes("`tests/unit/harness.test.ts`"), "the create-once sample test is named");
		assert(/extend/i.test(text), "contributors are told to extend both files");
	});

	await test("a non-ASCII source path still counts as source", async () => {
		const dir = await makeRepo("gate-unicode", workdir);
		const installed = run(["init", "--apply", "--root", dir]);
		equal(installed.code, 0, `init failed\n${installed.stdout}\n${installed.stderr}`);
		const git = (args) => spawnSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", ...args], { cwd: dir, encoding: "utf8" });
		git(["init", "-q"]);
		git(["add", "-A"]);
		git(["commit", "-qm", "base"]);
		const base = git(["rev-parse", "HEAD"]).stdout.trim();
		await writeFile(path.join(dir, "src", "café.ts"), "export const greeting = \"café\";\n");
		git(["add", "-A"]);
		git(["commit", "-qm", "add café"]);

		const result = spawnSync(process.execPath, ["scripts/check-pr-tests.mjs", base], { cwd: dir, encoding: "utf8" });
		equal(result.status, 1, `a non-ASCII source path must fail the gate\n${result.stdout}\n${result.stderr}`);
		assert(/café\.ts/.test(result.stderr), `the changed file must be named\n${result.stderr}`);
		await rm(dir, { recursive: true, force: true });
	});

	group("vault ownership");

	// Ownership, not containment, decides whether a directory may be replaced:
	// a real vault can sit under a vault root the user pointed at, and the
	// marker is what distinguishes the harness's own from theirs.
	const OWN_ROOT = path.join(workdir, "owner-vaults");
	const OWN_BUILD = path.join(workdir, "owner-build");
	await mkdir(OWN_BUILD, { recursive: true });
	await writeFile(path.join(OWN_BUILD, "main.js"), "/* owned bundle */\n");
	await writeFile(path.join(OWN_BUILD, "manifest.json"), JSON.stringify(MANIFEST));
	const odhOwn = (args) =>
		spawnSync(process.execPath, ["scripts/odh-vault.mjs", ...args], {
			cwd: bare,
			encoding: "utf8",
			env: { ...process.env, ODH_VAULT_ROOT: OWN_ROOT },
		});

	await test("refuses to replace a directory it did not create", async () => {
		const dir = path.join(OWN_ROOT, "someones-vault");
		await mkdir(dir, { recursive: true });
		await writeFile(path.join(dir, "notes.md"), "a note that must survive\n");

		const refused = odhOwn(["create", "--name", "someones-vault", "--plugin", "sample-plugin", "--artifact", OWN_BUILD, "--no-register"]);
		equal(refused.status, 2, `an unmarked directory must be refused\n${refused.stdout}\n${refused.stderr}`);
		assert(/not a harness test vault/.test(refused.stderr), `the refusal must name the marker\n${refused.stderr}`);
		assert(await exists(path.join(dir, "notes.md")), "the user's note was deleted");

		const forced = odhOwn(["create", "--name", "someones-vault", "--plugin", "sample-plugin", "--artifact", OWN_BUILD, "--no-register", "--force"]);
		equal(forced.status, 0, `--force must still allow replacing it\n${forced.stderr}`);
		assert(!(await exists(path.join(dir, "notes.md"))), "--force did not replace the directory");
		assert(await exists(path.join(dir, ".obsidian", "odh-test-vault.json")), "the replacement is not marked as ours");
	});

	await test("reuse does not adopt a directory it did not create", async () => {
		const dir = path.join(OWN_ROOT, "not-ours-today");
		await mkdir(dir, { recursive: true });
		await writeFile(path.join(dir, "journal.md"), "kept\n");

		const result = odhOwn(["create", "--name", "not-ours-today", "--plugin", "sample-plugin", "--artifact", OWN_BUILD, "--no-register", "--reuse"]);
		equal(result.status, 2, `reuse must not claim an unmarked directory\n${result.stderr}`);
		assert(!(await exists(path.join(dir, ".obsidian", "odh-test-vault.json"))), "a marker was written into a directory the harness did not create");
		assert(await exists(path.join(dir, "journal.md")), "the user's file was touched");
	});

	await test("reset --config leaves the vault managed", async () => {
		const created = odhOwn(["create", "--name", "managed-one", "--plugin", "sample-plugin", "--artifact", OWN_BUILD, "--no-register"]);
		equal(created.status, 0, `create failed\n${created.stderr}`);
		const reset = odhOwn(["reset", "--name", "managed-one", "--config"]);
		equal(reset.status, 0, `reset --config failed\n${reset.stderr}`);
		const dir = path.join(OWN_ROOT, "managed-one");
		assert(await exists(path.join(dir, ".obsidian", "odh-test-vault.json")), "the marker was destroyed, so the vault can never be removed again");
		const destroyed = odhOwn(["destroy", "--name", "managed-one"]);
		equal(destroyed.status, 0, `destroy after reset failed\n${destroyed.stderr}`);
		assert(!(await exists(dir)), "the vault was not removed");
	});

	await test("a build without styles.css removes the installed stylesheet", async () => {
		const artifacts = path.join(workdir, "css-build");
		await mkdir(artifacts, { recursive: true });
		await writeFile(path.join(artifacts, "main.js"), "/* bundle */\n");
		await writeFile(path.join(artifacts, "manifest.json"), JSON.stringify(MANIFEST));
		await writeFile(path.join(artifacts, "styles.css"), ".stale { color: red }\n");

		const first = odhOwn(["create", "--name", "css-vault", "--plugin", "sample-plugin", "--artifact", artifacts, "--no-register"]);
		equal(first.status, 0, `create failed\n${first.stderr}`);
		const installed = path.join(OWN_ROOT, "css-vault", ".obsidian", "plugins", "sample-plugin", "styles.css");
		assert(await exists(installed), "the stylesheet was not installed from the build");

		await rm(path.join(artifacts, "styles.css"));
		const second = odhOwn(["create", "--name", "css-vault", "--plugin", "sample-plugin", "--artifact", artifacts, "--no-register", "--reuse"]);
		equal(second.status, 0, `reuse failed\n${second.stderr}`);
		assert(!(await exists(installed)), "a stylesheet the build no longer ships is still installed");
	});

	group("PR test gate");

	await test("fails when source changes without tests", async () => {
		const result = spawnSync(process.execPath, ["scripts/check-pr-tests.mjs", "--files=src/main.ts,README.md"], { cwd: bare, encoding: "utf8" });
		equal(result.status, 1, `gate exit code\n${result.stdout}${result.stderr}`);
		assert(/does not change any tests/.test(result.stderr), "explains the failure");
	});

	await test("passes when source changes come with a test", async () => {
		const result = spawnSync(process.execPath, ["scripts/check-pr-tests.mjs", "--files=src/main.ts,tests/unit/harness.test.ts"], { cwd: bare, encoding: "utf8" });
		equal(result.status, 0, `gate exit code\n${result.stdout}${result.stderr}`);
	});

	await test("passes on maintainer waiver", async () => {
		const result = spawnSync(process.execPath, ["scripts/check-pr-tests.mjs", "--files=src/main.ts"], {
			cwd: bare,
			encoding: "utf8",
			env: { ...process.env, PR_LABELS: "skip-test-check" },
		});
		equal(result.status, 0, `waived gate exit code\n${result.stdout}${result.stderr}`);
	});

	await test("passes when only docs change", async () => {
		const result = spawnSync(process.execPath, ["scripts/check-pr-tests.mjs", "--files=README.md"], { cwd: bare, encoding: "utf8" });
		equal(result.status, 0, "docs-only change must not trip the gate");
	});

	group("test vault isolation");

	// Every test vault lives in the harness root, never in the repo, so a
	// delete can only ever destroy something disposable.
	const VAULTS_ROOT = path.join(workdir, "vaults");
	const odh = (args) =>
		spawnSync(process.execPath, ["scripts/odh-vault.mjs", ...args], {
			cwd: bare,
			encoding: "utf8",
			env: { ...process.env, ODH_VAULT_ROOT: VAULTS_ROOT },
		});

	await test("creates the vault in the harness root, never in the repo", async () => {
		await mkdir(path.join(bare, "build"), { recursive: true });
		await writeFile(path.join(bare, "build", "main.js"), "/* fixture bundle */\n");
		await writeFile(path.join(bare, "build", "manifest.json"), JSON.stringify(MANIFEST));
		const result = odh([
			"create",
			"--name",
			"odh-e2e-sample-plugin",
			"--plugin",
			"sample-plugin",
			"--artifact",
			"build",
			"--no-register",
		]);
		equal(result.status, 0, `create failed\n${result.stdout}\n${result.stderr}`);

		const vault = path.join(VAULTS_ROOT, "odh-e2e-sample-plugin");
		assert(await exists(vault), `vault not created under ${VAULTS_ROOT}`);
		assert(!vault.startsWith(bare + path.sep), "the vault must not live inside the repo");
		const enabled = JSON.parse(await readFile(path.join(vault, ".obsidian", "community-plugins.json"), "utf8"));
		equal(enabled.length, 1, "exactly one community plugin enabled");
		equal(enabled[0], "sample-plugin", "the plugin under test");
		assert(await exists(path.join(vault, ".obsidian", "plugins", "sample-plugin", "main.js")), "built main.js installed");
		const pluginFolders = await readdir(path.join(vault, ".obsidian", "plugins"));
		equal(pluginFolders.length, 1, `no foreign plugins: ${pluginFolders.join(", ")}`);
		assert(!(await exists(path.join(vault, ".obsidian", "themes"))), "no inherited themes");
	});

	await test("writes the marker that proves a vault is disposable", async () => {
		const marker = JSON.parse(
			await readFile(path.join(VAULTS_ROOT, "odh-e2e-sample-plugin", ".obsidian", "odh-test-vault.json"), "utf8"),
		);
		equal(marker.harness, "obsidian-dev-harness", "marker names the harness");
		equal(marker.vault, "odh-e2e-sample-plugin", "marker names the vault");
	});

	await test("refuses a directory under the root that it did not create", async () => {
		// The deterministic real-vs-test decision: no marker means "real vault",
		// even inside the test root.
		const lookalike = path.join(VAULTS_ROOT, "someone-elses-vault");
		await mkdir(path.join(lookalike, ".obsidian"), { recursive: true });
		await writeFile(path.join(lookalike, "important.md"), "# not disposable\n");
		for (const args of [
			["destroy", "--name", "someone-elses-vault", "--force"],
			["reset", "--name", "someone-elses-vault", "--all"],
			["open", "--name", "someone-elses-vault"],
		]) {
			const result = odh(args);
			assert(result.status !== 0, `${args[0]} accepted a vault without a marker`);
			assert(/not a harness test vault/.test(result.stderr), `no clear refusal for ${args[0]}: ${result.stderr}`);
		}
		assert(await exists(path.join(lookalike, "important.md")), "the lookalike vault must be untouched");
	});

	await test("seeds initial content like the Sandbox, never its plugins", async () => {
		// A stand-in for a vault whose notes you want: content comes across, the
		// .obsidian folder (plugins, themes, workspace) must not.
		const seed = path.join(bare, "tests", "e2e", "vault-seed");
		await mkdir(path.join(seed, "notes"), { recursive: true });
		await mkdir(path.join(seed, ".obsidian", "plugins", "foreign"), { recursive: true });
		await writeFile(path.join(seed, "notes", "welcome.md"), "# Seed note\n");
		await writeFile(path.join(seed, ".obsidian", "plugins", "foreign", "main.js"), "// must not travel");
		const result = odh([
			"create",
			"--name",
			"odh-e2e-seeded",
			"--plugin",
			"sample-plugin",
			"--artifact",
			"build",
			"--seed",
			seed,
			"--no-register",
		]);
		equal(result.status, 0, `seed create failed\n${result.stdout}${result.stderr}`);
		const vault = path.join(VAULTS_ROOT, "odh-e2e-seeded");
		assert(await exists(path.join(vault, "notes", "welcome.md")), "seed content copied");
		const plugins = await readdir(path.join(vault, ".obsidian", "plugins"));
		equal(plugins.length, 1, `seed must not bring plugins: ${plugins.join(", ")}`);
	});

	await test("persistent mode keeps accumulated data across runs", async () => {
		const args = ["create", "--name", "odh-e2e-persistent", "--plugin", "sample-plugin", "--artifact", "build", "--reuse", "--no-register"];
		odh(args);
		const vault = path.join(VAULTS_ROOT, "odh-e2e-persistent");
		await writeFile(path.join(vault, "accumulated.md"), "# produced by a previous run\n");
		const second = odh(args);
		equal(second.status, 0, `reuse failed\n${second.stdout}${second.stderr}`);
		assert(await exists(path.join(vault, "accumulated.md")), "data from the previous run must survive");
		const out = JSON.parse(second.stdout);
		equal(out.reused, true, "reported as reused");
	});

	await test("--reset content wipes notes but keeps plugin config", async () => {
		const result = odh(["reset", "--name", "odh-e2e-persistent", "--content"]);
		equal(result.status, 0, `reset failed\n${result.stdout}${result.stderr}`);
		const vault = path.join(VAULTS_ROOT, "odh-e2e-persistent");
		assert(!(await exists(path.join(vault, "accumulated.md"))), "notes removed");
		assert(await exists(path.join(vault, ".obsidian", "plugins", "sample-plugin")), "plugin config kept");
	});

	await test("prefers a one-shot build script over a watch build", async () => {
		// Most Obsidian repos have `build:dev` in watch mode; choosing it makes an
		// automated run hang forever (found on BRAT).
		const fixture = path.join(workdir, "buildchoice");
		await mkdir(path.join(fixture, "src"), { recursive: true });
		await writeFile(path.join(fixture, "manifest.json"), JSON.stringify(MANIFEST));
		await writeFile(path.join(fixture, "versions.json"), JSON.stringify({ "1.2.3": "1.5.0" }));
		await writeFile(
			path.join(fixture, "package.json"),
			JSON.stringify({ name: "x", scripts: { "build:dev": "node watch.mjs", "build:beta": "node build.mjs", build: "node build.mjs" } }),
		);
		const result = run(["init", "--apply"], { cwd: fixture });
		const state = JSON.parse(await readFile(path.join(fixture, ".obsidian-dev-harness.json"), "utf8"));
		equal(state.build.script, "build:beta", `expected a one-shot build script, got ${state.build.script}\n${result.stdout}`);
	});

	await test("does not install the sample test over a repo's own mock", async () => {
		// A repo with its own tests/mocks/obsidian.ts has a different API; the
		// sample test would fail to bundle against it (found on BRAT).
		const fixture = path.join(workdir, "ownmock");
		await mkdir(path.join(fixture, "tests", "mocks"), { recursive: true });
		await writeFile(path.join(fixture, "manifest.json"), JSON.stringify(MANIFEST));
		await writeFile(path.join(fixture, "versions.json"), JSON.stringify({ "1.2.3": "1.5.0" }));
		await writeFile(path.join(fixture, "package.json"), JSON.stringify({ name: "x", scripts: { build: "true" } }));
		await writeFile(path.join(fixture, "tests", "mocks", "obsidian.ts"), "export class Notice {}\n");
		await mkdir(path.join(fixture, "tests", "unit"), { recursive: true });
		await writeFile(
			path.join(fixture, "tests", "unit", "existing.test.ts"),
			'import { test } from "node:test";\nimport assert from "node:assert/strict";\n\ntest("a repo-owned suite", () => { assert.ok(true); });\n',
		);
		const result = run(["init", "--apply"], { cwd: fixture });
		equal(result.code, 0, `init failed\n${result.stdout}`);
		assert(!(await exists(path.join(fixture, "tests", "unit", "harness.test.ts"))), "sample test must not be installed");
		assert(/brings its own tests\/mocks\/obsidian\.ts/.test(result.stdout), `expected the reason in the output:\n${result.stdout}`);
	});

	await test("does not append a second policy when a Testing section exists", async () => {
		// Two competing testing policies in one file is worse than none: report,
		// do not append.
		const fixture = path.join(workdir, "handwritten");
		await mkdir(fixture, { recursive: true });
		await writeFile(path.join(fixture, "manifest.json"), JSON.stringify(MANIFEST));
		await writeFile(path.join(fixture, "versions.json"), JSON.stringify({ "1.2.3": "1.5.0" }));
		await writeFile(path.join(fixture, "package.json"), JSON.stringify({ name: "x", scripts: { build: "true" } }));
		await writeFile(
			path.join(fixture, "AGENTS.md"),
			"# Guidelines\n\n## Testing\n\nWe test by hand, on Tuesdays.\n",
		);
		const result = run(["init"], { cwd: fixture });
		assert(/hand-written testing section/.test(result.stdout), `expected a conflict note, got:\n${result.stdout}`);
		const text = await readFile(path.join(fixture, "AGENTS.md"), "utf8");
		equal((text.match(/## Testing/g) ?? []).length, 1, "no duplicate testing section");
		assert(!text.includes("odh:begin testing"), "block not appended without --force");
	});

	await test("--no-register leaves Obsidian's vault registry alone", async () => {
		const registry = JSON.parse(await readFile(path.join(os.homedir(), "Library", "Application Support", "obsidian", "obsidian.json"), "utf8").catch(() => '{"vaults":{}}'));
		const listed = Object.values(registry.vaults ?? {}).some((entry) => path.basename(entry.path ?? "") === "odh-e2e-sample-plugin");
		equal(listed, false, "selftest must never register a vault in the user's Obsidian");
	});

	await test("destroy removes the vault", async () => {
		const result = odh(["destroy", "--name", "odh-e2e-sample-plugin"]);
		equal(result.status, 0, `destroy failed\n${result.stdout}\n${result.stderr}`);
		assert(!(await exists(path.join(VAULTS_ROOT, "odh-e2e-sample-plugin"))), "vault directory removed");
	});

	await test("e2e runner only accepts vaults it created", async () => {
		const text = await readFile(path.join(bare, "tests", "e2e", "run-obsidian-cli.mjs"), "utf8");
		assert(text.includes('"ephemeral"'), "vaultMode branch present");
		assert(text.includes("odh-vault.mjs"), "delegates to the vault tool");
		assert(text.includes("odh-test-vault.json"), "checks the marker before running");
		assert(!text.includes("takeBackup"), "no backup/restore of an existing vault");
		assert(!/vaultMode === "existing"/.test(text), "existing-vault mode removed");
	});

	await test("asks before rebuilding a missing vault, and never rebuilds unasked", async () => {
		const text = await readFile(path.join(bare, "tests", "e2e", "run-obsidian-cli.mjs"), "utf8");
		assert(text.includes("Build a new test vault now? [y/N]"), "asks a person");
		assert(text.includes("process.env.ODH_YES"), "honours ODH_YES for scripts");
		assert(text.includes('process.argv.includes("--create")'), "honours --create for one run");
		// Default No: only an explicit y/yes builds. An empty line, a timeout or
		// any other word leaves the bench unbuilt.
		assert(/\^y\(es\)\?\$\/i\.test/.test(text), "only y/yes counts as yes");
		assert(text.includes("is not rebuilt without your say-so"), "fails when nobody said yes");
	});

	await test("refuses a vault name that escapes the harness root", async () => {
		for (const evil of ["../../etc", "..", "a/b"]) {
			const result = odh(["destroy", "--name", evil]);
			assert(result.status !== 0, `destroy accepted the name "${evil}"`);
			assert(/invalid vault name|outside/.test(result.stderr), `no clear refusal for "${evil}": ${result.stderr}`);
		}
	});

	await test("the vendored CLI can audit the repo it was installed into", async () => {
		// Regression: the vendored copy resolved templates relative to the repo,
		// so every `npm run harness:audit` failed with "template missing".
		const result = spawnSync(process.execPath, [".odh/harness.mjs", "audit", "--json"], { cwd: bare, encoding: "utf8" });
		equal(result.status, 0, `vendored audit failed\n${result.stdout}\n${result.stderr}`);
		const report = JSON.parse(result.stdout);
		assert(Array.isArray(report.checks), "vendored audit produced a report");
		assert(await exists(path.join(bare, ".odh", "templates", "scripts", "check-pr-tests.mjs")), "templates vendored");
	});

	await test("a suite with zero registered tests fails", async () => {
		// `describe` without a `test` still imports node:test, so the source-level
		// guard passes; only the runner's summary can catch it.
		if (!(await exists(path.join(bare, "node_modules", "esbuild")))) return;
		await writeFile(
			path.join(bare, "tests", "unit", "zz-noreg.test.ts"),
			'import { describe } from "node:test";\ndescribe("a suite with no cases", () => {});\n',
		);
		const result = spawnSync(process.execPath, ["scripts/run-unit-tests.mjs"], { cwd: bare, encoding: "utf8" });
		await rm(path.join(bare, "tests", "unit", "zz-noreg.test.ts"), { force: true });
		assert(result.status !== 0, "zero registered tests must fail the run");
		assert(/registers no test|only \d+ passing/.test(result.stdout + result.stderr), "explains the empty suite");
	});
	group("e2e runner vault safety");

	const e2eBin = path.join(workdir, "e2e-bin");
	const e2eLog = path.join(workdir, "e2e-obsidian.log");
	const e2eReloadCount = path.join(workdir, "e2e-reload-count");
	await mkdir(e2eBin, { recursive: true });
	const fakeObsidian = path.join(e2eBin, "obsidian");
	const fakeOpen = path.join(e2eBin, "open");
	await writeFile(
		fakeObsidian,
		`#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(e2eLog)}, JSON.stringify(args) + "\\n");
const has = (value) => args.includes(value);
if (has("--help")) { console.log("Obsidian CLI 1.13.0"); process.exit(0); }
if (has("plugin:reload")) {
  let count = 0;
  try { count = Number(fs.readFileSync(${JSON.stringify(e2eReloadCount)}, "utf8")) || 0; } catch {}
  count += 1;
  fs.writeFileSync(${JSON.stringify(e2eReloadCount)}, String(count));
  if (process.env.FAKE_RELOAD_FAIL_AT && count === Number(process.env.FAKE_RELOAD_FAIL_AT)) {
    process.kill(process.pid, "SIGKILL");
  }
  console.log("Reloaded sample-plugin");
  process.exit(0);
}
if (has("vaults")) { console.log(process.env.FAKE_VAULTS || "odh-e2e-sample-plugin"); process.exit(0); }
if (has("info=path")) {
  const vaultArg = args.find((arg) => arg.startsWith("vault=")) || "";
  const name = vaultArg.slice(6);
  console.log(process.env.FAKE_VAULT_ROOT ? require("node:path").join(process.env.FAKE_VAULT_ROOT, name) : "");
  process.exit(0);
}
if (has("plugins:restrict")) { console.log("off"); process.exit(0); }
if (has("plugins:enabled")) { console.log("sample-plugin\	1.2.3"); process.exit(0); }
if (has("commands")) { console.log("sample-plugin:open"); process.exit(0); }
if (has("dev:errors")) { console.log("No errors captured."); process.exit(0); }
if (has("dev:console")) { console.log("No console messages captured."); process.exit(0); }
if (has("eval")) {
  const code = (args.find((arg) => arg.startsWith("code=")) || "").slice(5);
  if (code.includes("'loaded'")) { console.log("=> loaded"); process.exit(0); }
  if (code.includes("manifest.version")) { console.log("=> 1.2.3"); process.exit(0); }
  if (code.includes("pluginTabs")) { console.log("=> no"); process.exit(0); }
  console.log("=> ok"); process.exit(0);
}
console.log("ok");
`,
	);
	await writeFile(
		fakeOpen,
		`#!${process.execPath}
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(e2eLog)}, JSON.stringify(["open", ...process.argv.slice(2)]) + "\\n");
if (process.env.FAKE_OPEN_FAIL === "1") { console.error("fake open failed"); process.exit(1); }
process.exit(0);
`,
	);
	await chmod(fakeObsidian, 0o755);
	await chmod(fakeOpen, 0o755);

	const makeE2eFixture = async (name, mode) => {
		const dir = await makeRepo(name, workdir);
		await mkdir(path.join(dir, "build"), { recursive: true });
		await writeFile(path.join(dir, "build", "main.js"), "/* e2e fixture bundle */\n");
		await writeFile(path.join(dir, "build", "manifest.json"), JSON.stringify(MANIFEST));
		await writeFile(
			path.join(dir, "package.json"),
			JSON.stringify({ name: "sample-plugin", version: "0.0.0", main: "main.js", scripts: { build: "true", "build:dev": "true" } }, null, 2) + "\n",
		);
		const init = run(["init", "--apply"], { cwd: dir });
		equal(init.code, 0, `init failed for ${name}\n${init.stdout}\n${init.stderr}`);
		const configPath = path.join(dir, ".obsidian-dev-harness.json");
		const state = JSON.parse(await readFile(configPath, "utf8"));
		state.build.script = "build";
		state.build.artifactDir = "build";
		state.e2e = { ...(state.e2e || {}), vaultMode: mode };
		await writeFile(configPath, JSON.stringify(state, null, 2) + "\n");
		return dir;
	};

	const makeHome = async (name, withRegistry = true) => {
		const home = path.join(workdir, name);
		await mkdir(path.join(home, "Library", "Application Support", "obsidian"), { recursive: true });
		if (withRegistry) {
			await writeFile(path.join(home, "Library", "Application Support", "obsidian", "obsidian.json"), '{"vaults":{}}\n');
		}
		return home;
	};

	const e2eEnv = (home, vaultRoot, vaultName, extra = {}) => ({
		...process.env,
		PATH: `${e2eBin}:${process.env.PATH}`,
		HOME: home,
		ODH_VAULT_ROOT: vaultRoot,
		OBSIDIAN_CLI: fakeObsidian,
		FAKE_VAULTS: vaultName,
		FAKE_VAULT_ROOT: vaultRoot,
		...extra,
	});
	const runE2e = (dir, env) =>
		spawnSync(process.execPath, [path.join(dir, "tests", "e2e", "run-obsidian-cli.mjs")], {
			cwd: dir,
			encoding: "utf8",
			env,
		});
	const vaultTool = (dir, args, env) =>
		spawnSync(process.execPath, [path.join(dir, "scripts", "odh-vault.mjs"), ...args], {
			cwd: dir,
			encoding: "utf8",
			env,
		});

	await test("persistent mode keeps an existing vault when setup fails at open", async () => {
		const dir = await makeE2eFixture("e2e-persistent", "persistent");
		const home = await makeHome("e2e-home-persistent");
		const root = path.join(workdir, "e2e-vaults-persistent");
		const name = "odh-e2e-sample-plugin";
		const vault = path.join(root, name);
		const env = e2eEnv(home, root, name);
		const created = vaultTool(dir, ["create", "--name", name, "--plugin", "sample-plugin", "--artifact", "build", "--no-register"], env);
		equal(created.status, 0, `fixture vault create failed\n${created.stdout}\n${created.stderr}`);
		await writeFile(path.join(vault, "keep-me.md"), "a note that must survive\n");

		const result = runE2e(dir, { ...env, FAKE_OPEN_FAIL: "1" });
		assert(
			await exists(path.join(vault, "keep-me.md")),
			`persistent setup failure deleted the existing vault\n${result.stdout}\n${result.stderr}`,
		);
		const output = result.stdout + result.stderr;
		assert(/kept/i.test(output), `output must say the vault was kept\n${output}`);
		assert(output.includes("--destroy-vault"), `output must name --destroy-vault\n${output}`);
	});

	await test("ephemeral mode removes the vault it created when setup fails at open", async () => {
		const dir = await makeE2eFixture("e2e-ephemeral", "ephemeral");
		const home = await makeHome("e2e-home-ephemeral");
		const root = path.join(workdir, "e2e-vaults-ephemeral");
		const name = "odh-e2e-sample-plugin";
		const vault = path.join(root, name);
		const env = e2eEnv(home, root, name, { FAKE_OPEN_FAIL: "1" });

		const result = runE2e(dir, env);
		assert(!(await exists(vault)), `ephemeral vault created by this run was not removed\n${result.stdout}\n${result.stderr}`);
	});

	await test("setup failure before create leaves a persistent vault untouched", async () => {
		const dir = await makeE2eFixture("e2e-precreate", "persistent");
		const home = await makeHome("e2e-home-precreate", false);
		const root = path.join(workdir, "e2e-vaults-precreate");
		const name = "odh-e2e-sample-plugin";
		const vault = path.join(root, name);
		const env = e2eEnv(home, root, name);
		const created = vaultTool(dir, ["create", "--name", name, "--plugin", "sample-plugin", "--artifact", "build", "--no-register"], env);
		equal(created.status, 0, `fixture vault create failed\n${created.stdout}\n${created.stderr}`);
		await writeFile(path.join(vault, "keep-me.md"), "a note that must survive\n");

		const result = runE2e(dir, env);
		assert(
			await exists(path.join(vault, "keep-me.md")),
			`pre-create setup failure deleted a vault the run did not create\n${result.stdout}\n${result.stderr}`,
		);
	});

	await test("a failing cleanup command still removes the ephemeral vault", async () => {
		const dir = await makeE2eFixture("e2e-cleanup", "ephemeral");
		const home = await makeHome("e2e-home-cleanup");
		const root = path.join(workdir, "e2e-vaults-cleanup");
		const name = "odh-e2e-sample-plugin";
		const vault = path.join(root, name);
		const previousName = "previous-vault";
		const previousPath = path.join(root, previousName);
		const registryFile = path.join(home, "Library", "Application Support", "obsidian", "obsidian.json");
		await writeFile(registryFile, JSON.stringify({ vaults: { prev: { path: previousPath, ts: 1 } } }) + "\n");
		await writeFile(e2eReloadCount, "0");
		const env = e2eEnv(home, root, name, {
			FAKE_OPEN_FAIL: "0",
			FAKE_RELOAD_FAIL_AT: "2",
			FAKE_VAULTS: `${name}\n${previousName}`,
		});

		const result = runE2e(dir, env);
		assert(
			!(await exists(vault)),
			`a cleanup reload failure skipped removing the ephemeral vault\n${result.stdout}\n${result.stderr}`,
		);
		assert(
			/plugin:reload|cleanup/i.test(result.stdout + result.stderr),
			`the cleanup failure must be reported\n${result.stdout}\n${result.stderr}`,
		);
	});

	group("forensics");

	const sqliteAvailable = spawnSync("sqlite3", ["--version"], { encoding: "utf8" }).status === 0;
	const forensicsArgs = (extra = []) => [
		path.join(SKILL_DIR, "scripts", "forensics.mjs"),
		"--hermes-db", path.join(workdir, "hermes.db"),
		"--copilot-db", path.join(workdir, "copilot.db"),
		"--state-dir", path.join(workdir, "fstate"),
		"--out", path.join(workdir, "digest.md"),
		"--days", "3650",
		...extra,
	];

	if (sqliteAvailable) {
		const seed = (db, sql) => spawnSync("sqlite3", [db, sql], { encoding: "utf8" });
		await test("reads both stores and writes a digest", async () => {
			seed(path.join(workdir, "hermes.db"), `
				CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, tool_calls TEXT, tool_name TEXT, timestamp REAL);
				INSERT INTO messages (session_id, role, content, tool_name, timestamp) VALUES
				  ('s1','user','Set up the harness for my obsidian plugin','user',${Date.now() / 1000}),
				  ('s1','tool','Error: dev:console requires dev:debug on before capture','terminal',${Date.now() / 1000}),
				  ('s1','assistant','Routine prose about nothing in particular','assistant',${Date.now() / 1000});
			`);
			seed(path.join(workdir, "copilot.db"), `
				CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, cwd TEXT, repository TEXT, branch TEXT, summary TEXT, created_at TEXT, updated_at TEXT);
				CREATE TABLE IF NOT EXISTS turns (id INTEGER PRIMARY KEY, session_id TEXT, turn_index INTEGER, user_message TEXT, assistant_response TEXT, timestamp TEXT);
				INSERT INTO sessions (id, cwd) VALUES ('c1','/tmp/plugin-worktree');
				INSERT INTO turns (session_id, turn_index, user_message, assistant_response, timestamp) VALUES
				  ('c1', 1, 'deploy the obsidian plugin to the sandbox', 'Deployed and reloaded the plugin.', '2026-07-01T10:00:00Z');
			`);
			const result = spawnSync(process.execPath, forensicsArgs(["--json"]), { encoding: "utf8" });
			equal(result.status, 0, `forensics failed\n${result.stdout}\n${result.stderr}`);
			const report = JSON.parse(result.stdout);
			assert(report.hermes.messages >= 2, "hermes messages matched");
			assert(report.copilot.turns >= 1, "copilot turns matched");
			const digest = await readFile(path.join(workdir, "digest.md"), "utf8");
			assert(digest.includes("requires dev:debug"), "the failure signal reached the digest");
			assert(digest.includes("sandbox"), "copilot material reached the digest");
			assert(!digest.includes("Routine prose"), "routine assistant prose is filtered out");
		});

		await test("never modifies either store", async () => {
			const hash = async (p) => (await import("node:crypto")).createHash("sha256").update(await readFile(p)).digest("hex");
			const before = [await hash(path.join(workdir, "hermes.db")), await hash(path.join(workdir, "copilot.db"))];
			spawnSync(process.execPath, forensicsArgs(), { encoding: "utf8" });
			const after = [await hash(path.join(workdir, "hermes.db")), await hash(path.join(workdir, "copilot.db"))];
			equal(after.join(","), before.join(","), "store bytes must be identical after a run");
		});

		await test("advances the watermark, and --dry-run does not", async () => {
			const statePath = path.join(workdir, "fstate", "forensics-state.json");
			const first = JSON.parse(await readFile(statePath, "utf8"));
			assert(first.since, "watermark recorded");
			await new Promise((resolve) => setTimeout(resolve, 1100));
			spawnSync(process.execPath, forensicsArgs(["--dry-run"]), { encoding: "utf8" });
			const second = JSON.parse(await readFile(statePath, "utf8"));
			equal(second.since, first.since, "--dry-run must not advance the watermark");
		});
	} else {
		skip("reads both stores and writes a digest", "sqlite3 not on PATH");
		skip("never modifies either store", "sqlite3 not on PATH");
		skip("advances the watermark, and --dry-run does not", "sqlite3 not on PATH");
	}

	await test("upgrade keeps the artifact directory the repo configured", async () => {
		const dir = await makeRepo("keep-artifact", workdir);
		equal(run(["init", "--apply", "--root", dir]).code, 0, "init failed");
		const statePath = path.join(dir, ".obsidian-dev-harness.json");
		const state = JSON.parse(await readFile(statePath, "utf8"));
		state.build.artifactDir = ".";
		state.build.script = "build:prod";
		await writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`);

		const out = run(["upgrade", "--apply", "--root", dir]);
		equal(out.code, 0, `upgrade failed\n${out.stdout}\n${out.stderr}`);
		const after = JSON.parse(await readFile(statePath, "utf8"));
		equal(after.build.artifactDir, ".", "upgrade replaced the configured artifact directory with the detected default");
	});

	await test("a rollup outfile is read when nothing is built yet", async () => {
		const dir = await makeRepo("rollup-detect", workdir);
		await writeFile(
			path.join(dir, "rollup.config.mjs"),
			'export default { output: { dir: ".", format: "cjs" } };\n',
		);
		equal(run(["init", "--apply", "--root", dir]).code, 0, "init failed");
		const state = JSON.parse(await readFile(path.join(dir, ".obsidian-dev-harness.json"), "utf8"));
		equal(state.build.artifactDir, ".", "a rollup repository that builds into the root must not be recorded as building into build/");
	});

	group("deploy and workflow");

	// A failed reload is silent today: the copy succeeds, deploy exits 0, and the
	// next test run inspects the previous bundle still held in memory.
	{
		const deployRepo = path.join(workdir, "deploy-repo");
		const vault = path.join(workdir, "DeployVault");
		const fakeBin = path.join(workdir, "fake-obsidian");
		await mkdir(path.join(deployRepo, "build"), { recursive: true });
		await mkdir(path.join(vault, ".obsidian", "plugins"), { recursive: true });
		await writeFile(path.join(deployRepo, "manifest.json"), JSON.stringify(MANIFEST));
		await writeFile(path.join(deployRepo, "package.json"), JSON.stringify({ name: "d", scripts: { build: "true" } }));
		await writeFile(path.join(deployRepo, "build", "main.js"), "/* bundle */\n");
		await writeFile(path.join(deployRepo, "build", "manifest.json"), JSON.stringify(MANIFEST));
		await mkdir(fakeBin, { recursive: true });
		const fakeCli = path.join(fakeBin, "obsidian");
		await writeFile(
			fakeCli,
			`#!${process.execPath}
const args = process.argv.slice(2).join(" ");
if (args.includes("info=path")) { process.stdout.write("=> ${vault}\\n"); process.exit(0); }
if (args.includes("plugins:enabled")) { process.stdout.write("sample-plugin\	1.2.3\\n"); process.exit(0); }
if (args.includes("plugin:reload")) { process.stderr.write("Error: plugin not found\\n"); process.exit(7); }
process.exit(0);
`,
		);
		await import("node:fs/promises").then(({ chmod }) => chmod(fakeCli, 0o755));
		const deployEnv = { ...process.env, OBSIDIAN_CLI: fakeCli };

		await test("a failed reload makes deploy exit nonzero and says so", async () => {
			const result = spawnSync(process.execPath, [HARNESS, "deploy", "--vault", "DeployVault", "--root", deployRepo], {
				encoding: "utf8",
				env: deployEnv,
			});
			equal(result.status, 1, `a failed reload must not exit 0\n${result.stdout}\n${result.stderr}`);
			assert(/plugin:reload failed/.test(result.stderr), `the failure must be named\n${result.stderr}`);
			assert(/already in|nothing was rolled back/.test(result.stderr), `the message must say the files were copied\n${result.stderr}`);
			assert(!/^reloaded$/m.test(result.stdout), `deploy must not claim success\n${result.stdout}`);
		});
	}

	await test("the gate reruns when a waiver label changes", async () => {
		const workflow = await readFile(path.join(SKILL_DIR, "templates", ".github/workflows/pr-tests.yml"), "utf8");
		assert(/types:\s*\[[^\]]*labeled/.test(workflow), "the workflow must run on `labeled` so a waiver applies without a new push");
		assert(/types:\s*\[[^\]]*unlabeled/.test(workflow), "the workflow must run on `unlabeled` so a withdrawn waiver is re-checked");
		assert(/types:\s*\[[^\]]*opened/.test(workflow), "the existing activity types must stay");
	});

	group("local mode");

	const localRepo = path.join(workdir, "local-repo");
	const localWsRoot = path.join(workdir, "ws");
	await mkdir(path.join(localRepo, "src"), { recursive: true });
	await writeFile(path.join(localRepo, "manifest.json"), JSON.stringify({ ...MANIFEST, id: "local-plugin" }));
	await writeFile(path.join(localRepo, "versions.json"), JSON.stringify({ "1.2.3": "1.5.0" }));
	await writeFile(path.join(localRepo, "package.json"), JSON.stringify({ name: "local-plugin", scripts: { build: "true" } }));
	await writeFile(path.join(localRepo, "src", "index.ts"), 'export const greet = (n: string) => `hi ${n}`;\n');
	await linkDeps(localRepo);
	const localEnv = { ...process.env, ODH_WORKSPACE_ROOT: localWsRoot };
	const localRun = (args, opts = {}) => spawnSync(process.execPath, [HARNESS, ...args], { cwd: localRepo, encoding: "utf8", env: localEnv, ...opts });

	await test("installs the harness outside the repo and leaves it untouched", async () => {
		const before = (await readdir(localRepo, { recursive: true })).sort().join("\n");
		const result = localRun(["local"]);
		equal(result.status, 0, `local failed\n${result.stdout}\n${result.stderr}`);
		const after = (await readdir(localRepo, { recursive: true })).sort().join("\n");
		equal(after, before, "local mode must not add a single file to the repository");
		const ws = path.join(localWsRoot, "local-plugin");
		assert(await exists(path.join(ws, "scripts", "run-unit-tests.mjs")), "runner installed in the workspace");
		assert(await exists(path.join(ws, "harness.json")), "workspace state recorded");
		const state = JSON.parse(await readFile(path.join(ws, "harness.json"), "utf8"));
		equal(state.mode, "local", "mode recorded as local");
		equal(state.repoRoot, await realpath(localRepo), "repo root recorded");
	});

	await test("a second local run keeps the mock the developer extended", async () => {
		const ws = path.join(localWsRoot, "local-plugin");
		const mock = path.join(ws, "tests", "mocks", "obsidian.ts");
		const before = await readFile(mock, "utf8");
		await writeFile(mock, `${before}\nexport const __developerExtension = true;\n`);

		const again = localRun(["local"]);
		equal(again.status, 0, `second local run failed\n${again.stdout}\n${again.stderr}`);
		const after = await readFile(mock, "utf8");
		assert(after.includes("__developerExtension"), "the second run replaced the mock the developer had extended");
	});

	await test("the workspace runner tests the plugin through @plugin/*", async () => {
		if (!(await exists(path.join(localRepo, "node_modules", "esbuild")))) return;
		const ws = path.join(localWsRoot, "local-plugin");
		const runner = path.join(ws, "scripts", "run-unit-tests.mjs");
		const first = spawnSync(process.execPath, [runner, "--root", localRepo, "--tests", path.join(ws, "tests")], { encoding: "utf8" });
		equal(first.status, 0, `runner failed\n${first.stdout}\n${first.stderr}`);
		await writeFile(
			path.join(ws, "tests", "unit", "alias.test.ts"),
			'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { greet } from "@plugin/index";\n\ntest("alias resolves", () => { assert.equal(greet("x"), "hi x"); });\n',
		);
		const second = spawnSync(process.execPath, [runner, "--root", localRepo, "--tests", path.join(ws, "tests")], { encoding: "utf8" });
		equal(second.status, 0, `alias import failed\n${second.stdout}\n${second.stderr}`);
	});

	await test("promote writes the harness into the repo", async () => {
		const ws = path.join(localWsRoot, "local-plugin");
		const result = localRun(["promote", "--workspace", ws]);
		equal(result.status, 0, `promote failed\n${result.stdout}\n${result.stderr}`);
		assert(await exists(path.join(localRepo, "tests", "unit", "harness.test.ts")), "unit tests now in the repo");
		assert(await exists(path.join(localRepo, ".obsidian-dev-harness.json")), "repo state written");
		const state = JSON.parse(await readFile(path.join(ws, "harness.json"), "utf8"));
		equal(state.mode, "promoted", "workspace marked promoted");
	});

} finally {
	if (KEEP) {
		console.log(`\nfixtures kept in ${workdir}`);
	} else {
		await rm(workdir, { recursive: true, force: true });
	}
}

// --- the install shim -----------------------------------------------------
// A repo can carry `npm run harness:audit` with no `.odh/` behind it, because a
// clone, a branch switch, or a deleted directory can leave the scripts and drop
// the harness. The shim must say how to get it, not print MODULE_NOT_FOUND.

group("install shim");

{
	const shim = path.join(SKILL_DIR, "templates", "scripts", "odh.mjs");
	const dir = await mkdtemp(path.join(os.tmpdir(), "odh-shim-"));

	await test("points at the curl installer when the harness is missing", async () => {
		const out = spawnSync(process.execPath, [shim, "audit"], { cwd: dir, encoding: "utf8" });
		equal(out.status, 1, "exits 1");
		assert(out.stderr.includes("curl -fsSL"), `no install command in output:\n${out.stderr}`);
		assert(out.stderr.includes("obsidian-dev-harness"), "names the repository");
		assert(!out.stderr.includes("MODULE_NOT_FOUND"), "no raw module error leaked");
	});

	await test("forwards to the vendored harness and keeps its exit code", async () => {
		await mkdir(path.join(dir, ".odh"), { recursive: true });
		await writeFile(
			path.join(dir, ".odh", "harness.mjs"),
			'console.log("args:" + process.argv.slice(2).join(","));process.exit(3);\n',
			"utf8",
		);
		const out = spawnSync(process.execPath, [shim, "audit", "--json"], { cwd: dir, encoding: "utf8" });
		equal(out.status, 3, "exit code passed through");
		assert(out.stdout.includes("args:audit,--json"), `arguments not forwarded:\n${out.stdout}`);
	});

	await rm(dir, { recursive: true, force: true });
}

// --- store review ----------------------------------------------------------

group("store review");

await test("flags the two things the directory rejects first", async () => {
	const dir = await makeRepo("review-bad", workdir);
	await writeFile(
		path.join(dir, "manifest.json"),
		`${JSON.stringify({ ...MANIFEST, description: "Mirrors things 🎉" }, null, 2)}\n`,
	);
	const out = run(["review", "--root", dir]);
	equal(out.code, 1, "a repo the bot would reject must exit 1");
	assert(out.stdout.includes("FAIL eslint-plugin"), `missing plugin not reported:\n${out.stdout}`);
	assert(out.stdout.includes("FAIL manifest-description"), `description problem not reported:\n${out.stdout}`);
	assert(out.stdout.includes("FAIL eslint-config"), `missing config not reported:\n${out.stdout}`);
});

await test("passes a repo that carries the floor, the config and the hygiene", async () => {
	const dir = await makeRepo("review-good", workdir);
	await writeFile(
		path.join(dir, "package.json"),
		`${JSON.stringify(
			{
				name: "sample-plugin",
				version: "0.0.0",
				main: "main.js",
				scripts: { build: "node esbuild.config.mjs", lint: "eslint ." },
				devDependencies: {
					esbuild: "^0.28.1",
					obsidian: "1.11.4",
					typescript: "^5.9.2",
					"eslint-plugin-obsidianmd": "^0.6.0",
					eslint: "^9.39.1",
				},
			},
			null,
			2,
		)}\n`,
	);
	await writeFile(
		path.join(dir, "eslint.config.mjs"),
		'import { defineConfig, globalIgnores } from "eslint/config";\n' +
			'import obsidianmd from "eslint-plugin-obsidianmd";\n' +
			'export default defineConfig([\n' +
			'  globalIgnores(["node_modules", "main.js", ".odh"]),\n' +
			"  ...obsidianmd.configs.recommended,\n" +
			'  { languageOptions: { parserOptions: { projectService: true } } },\n' +
			"]);\n",
	);
	await writeFile(path.join(dir, "README.md"), "# Sample\n");
	await writeFile(path.join(dir, "LICENSE"), "MIT\n");
	await writeFile(path.join(dir, "CONTRIBUTING.md"), "# Contributing\n");
	await mkdir(path.join(dir, ".github", "workflows"), { recursive: true });
	await writeFile(
		path.join(dir, ".github", "workflows", "release.yml"),
		"jobs:\n  release:\n    steps:\n      - uses: actions/attest-build-provenance@v2\n        with:\n          subject-path: main.js\n",
	);
	const out = run(["review", "--root", dir]);
	equal(out.code, 0, `a prepared repo must not fail review:\n${out.stdout}`);
	assert(!/FAIL/.test(out.stdout), `unexpected blocking issue:\n${out.stdout}`);
	await rm(dir, { recursive: true, force: true });
});

group("work records");

await test("a github origin puts records on the tracker, not in docs/", async () => {
	const dir = await makeRepo("records-github", workdir);
	spawnSync("git", ["init", "-q"], { cwd: dir });
	spawnSync("git", ["remote", "add", "origin", "git@github.com:owner/sample-plugin.git"], { cwd: dir });
	const out = run(["init", "--apply", "--root", dir]);
	equal(out.code, 0, `init --apply failed:\n${out.stdout}\n${out.stderr}`);
	const state = JSON.parse(await readFile(path.join(dir, ".obsidian-dev-harness.json"), "utf8"));
	equal(state.records, "artifacts", "a github remote must select the artifact route");
	assert(!(await exists(path.join(dir, "docs", "README.md"))), "the docs/ layout must not be installed beside a tracker");
	const agents = await readFile(path.join(dir, "AGENTS.md"), "utf8");
	assert(agents.includes("harness:record"), "the testing block must name the record command");
	await rm(dir, { recursive: true, force: true });
});

await test("no remote keeps the docs/ layout", async () => {
	const dir = await makeRepo("records-noremote", workdir);
	const out = run(["init", "--apply", "--root", dir]);
	equal(out.code, 0, `init --apply failed:\n${out.stdout}\n${out.stderr}`);
	const state = JSON.parse(await readFile(path.join(dir, ".obsidian-dev-harness.json"), "utf8"));
	equal(state.records, "files", "a repo with no remote has nowhere else to put a record");
	assert(await exists(path.join(dir, "docs", "README.md")), "the docs/ layout must be installed when it is the record");
	await rm(dir, { recursive: true, force: true });
});

await test("a second record edits its own comment instead of posting another", async () => {
	const dir = await makeRepo("records-comment", workdir);
	const bin = path.join(workdir, "fake-gh-bin");
	await mkdir(bin, { recursive: true });
	const log = path.join(workdir, "gh-calls.log");
	const fakeGh = path.join(bin, "gh");
	await writeFile(
		fakeGh,
		`#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\\n");
const comments = process.env.FAKE_COMMENT_ID
? [{ id: Number(process.env.FAKE_COMMENT_ID), body: "<!-- odh-record spec -->\\nold spec" }]
: [];
if (args[0] === "repo") { process.stdout.write("owner/sample-plugin\\n"); process.exit(0); }
if (args[0] === "issue" && args[1] === "artifact") { process.exit(1); }
if (args[0] === "api" && args[1] && args[1].startsWith("repos/")) { process.stdout.write(JSON.stringify(comments)); process.exit(0); }
process.exit(0);
`,
	);
	await import("node:fs/promises").then(({ chmod }) => chmod(fakeGh, 0o755));

	const env = (extra) => ({ ...process.env, PATH: `${bin}:${process.env.PATH}`, ...extra });
	await writeFile(path.join(dir, "spec.md"), "# Spec v2\n");

	// No marked comment yet: create one.
	const created = spawnSync(process.execPath, [path.resolve("scripts/harness.mjs"), "record", "spec", "--issue", "5", "--body-file", "spec.md", "--root", dir], {
		encoding: "utf8",
		env: env({ FAKE_COMMENT_ID: "" }),
	});
	equal(created.status, 0, `first record failed\n${created.stdout}\n${created.stderr}`);
	assert(/issue comment 5/.test(await readFile(log, "utf8")), "the first record must create a comment");

	// A marked comment now exists: the same record must be edited in place.
	await writeFile(log, "");
	const updated = spawnSync(process.execPath, [path.resolve("scripts/harness.mjs"), "record", "spec", "--issue", "5", "--body-file", "spec.md", "--root", dir], {
		encoding: "utf8",
		env: env({ FAKE_COMMENT_ID: "4242" }),
	});
	equal(updated.status, 0, `second record failed\n${updated.stdout}\n${updated.stderr}`);
	const calls = await readFile(log, "utf8");
	assert(!/issue comment/.test(calls), `a second copy was posted instead of an edit:\n${calls}`);
	assert(/--method PATCH repos\/owner\/sample-plugin\/issues\/comments\/4242/.test(calls), `the existing comment was not patched:\n${calls}`);
	assert(/updated spec as comment/.test(updated.stdout), `the report must say it updated the record:\n${updated.stdout}`);
	await rm(dir, { recursive: true, force: true });
});

await test("record refuses to invent a body or a target", async () => {
	const dir = await makeRepo("records-usage", workdir);
	const noBody = run(["record", "spec", "--root", dir]);
	equal(noBody.code, 2, "a missing --body-file must be a usage error");
	assert(noBody.stderr.includes("--body-file"), `unhelpful message:\n${noBody.stderr}`);
	const missing = run(["record", "spec", "--body-file", "nope.md", "--root", dir]);
	equal(missing.code, 2, "a body file that does not exist must be a usage error");
	const badKind = run(["record", "notes", "--body-file", "x.md", "--root", dir]);
	equal(badKind.code, 2, "an unknown record kind must be a usage error");
	await writeFile(path.join(dir, "spec.md"), "# Spec\n");
	const oldBin = path.join(workdir, "fake-gh-old");
	await mkdir(oldBin, { recursive: true });
	await writeFile(path.join(oldBin, "gh"), `#!${process.execPath}\nif (process.argv[2] === "issue" && process.argv[3] === "artifact") process.exit(1);\nprocess.exit(0);\n`);
	await import("node:fs/promises").then(({ chmod }) => chmod(path.join(oldBin, "gh"), 0o755));
	const dry = spawnSync(process.execPath, [path.resolve("scripts/harness.mjs"), "record", "spec", "--issue", "5", "--body-file", "spec.md", "--dry-run", "--root", dir], {
		encoding: "utf8",
		env: { ...process.env, PATH: `${oldBin}:${process.env.PATH}` },
	});
	equal(dry.status, 0, `dry run failed:\n${dry.stderr}`);
	assert(dry.stdout.includes("gh issue comment 5"), `dry run must name the command:\n${dry.stdout}`);
	await rm(dir, { recursive: true, force: true });
});

// A fake gh that models a gh with issue artifacts (2.108+) or an older one.
// Artifacts live in a JSON state file, so create, edit and list agree.
async function fakeArtifactGh(key, { issueCapable = true } = {}) {
	const bin = path.join(workdir, `fake-gh-${key}`);
	const log = path.join(workdir, `fake-gh-${key}.log`);
	const state = path.join(workdir, `fake-gh-${key}.json`);
	await mkdir(bin, { recursive: true });
	await writeFile(state, "[]");
	const script = [
		`#!${process.execPath}`,
		"const fs = require(\"node:fs\");",
		"const args = process.argv.slice(2);",
		`fs.appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\\n");`,
		`const read = () => { try { return JSON.parse(fs.readFileSync(${JSON.stringify(state)}, "utf8")); } catch { return []; } };`,
		"const write = (items) => fs.writeFileSync(" + JSON.stringify(state) + ", JSON.stringify(items));",
		"if (args[0] === \"extension\") process.exit(1);",
		"if (args[0] === \"repo\") { process.stdout.write(\"owner/sample-plugin\\n\"); process.exit(0); }",
		"if (args[0] === \"issue\" && args[1] === \"artifact\") {",
		`\tif (!${JSON.stringify(issueCapable)}) { process.stderr.write("unknown command\\n"); process.exit(1); }`,
		"\tif (args[2] === \"--help\") { process.stdout.write(\"Issue artifacts are in preview\\n\"); process.exit(0); }",
		"\tif (args[2] === \"list\") { process.stdout.write(JSON.stringify(read())); process.exit(0); }",
		"\tif (args[2] === \"create\") {",
		"\t\tconst items = read();",
		"\t\tconst next = items.length ? Math.max(...items.map((i) => i.number)) + 1 : 1;",
		"\t\titems.push({ number: next, name: args[args.indexOf(\"--name\") + 1] });",
		"\t\twrite(items); process.exit(0);",
		"\t}",
		"\tif (args[2] === \"edit\") process.exit(0);",
		"}",
		"if (args[0] === \"api\" && args[1] && args[1].startsWith(\"repos/\")) { process.stdout.write(\"[]\"); process.exit(0); }",
		"process.exit(0);",
	].join("\n");
	await writeFile(path.join(bin, "gh"), script);
	await import("node:fs/promises").then(({ chmod }) => chmod(path.join(bin, "gh"), 0o755));
	return { bin, log, state, env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } };
}

await test("an issue record is published as an artifact when gh supports it", async () => {
	const dir = await makeRepo("records-issue-create", workdir);
	const fake = await fakeArtifactGh("issue-create");
	await writeFile(path.join(dir, "spec.md"), "# Spec\n");
	const out = spawnSync(process.execPath, [path.resolve("scripts/harness.mjs"), "record", "spec", "--issue", "268", "--body-file", "spec.md", "--root", dir], {
		encoding: "utf8",
		env: fake.env,
	});
	equal(out.status, 0, `record failed\n${out.stdout}\n${out.stderr}`);
	const calls = await readFile(fake.log, "utf8");
	assert(/issue artifact create 268 --name spec --body-file spec.md/.test(calls), `no issue artifact was created:\n${calls}`);
	assert(!/\bcomment\b/.test(calls), `an issue record must not post a comment when gh can publish an artifact:\n${calls}`);
	assert(/published spec as artifact "spec" on issue 268/.test(out.stdout), `the report must name the artifact:\n${out.stdout}`);
	equal(JSON.parse(await readFile(fake.state, "utf8")).length, 1, "exactly one artifact must exist");
	await rm(dir, { recursive: true, force: true });
});

await test("a second issue record edits artifact 1 instead of creating another", async () => {
	const dir = await makeRepo("records-issue-edit", workdir);
	const fake = await fakeArtifactGh("issue-edit");
	await writeFile(fake.state, JSON.stringify([{ number: 1, name: "spec" }]));
	await writeFile(path.join(dir, "spec.md"), "# Spec v2\n");
	const out = spawnSync(process.execPath, [path.resolve("scripts/harness.mjs"), "record", "spec", "--issue", "268", "--body-file", "spec.md", "--root", dir], {
		encoding: "utf8",
		env: fake.env,
	});
	equal(out.status, 0, `second record failed\n${out.stdout}\n${out.stderr}`);
	const calls = await readFile(fake.log, "utf8");
	assert(/issue artifact edit 268 1 --body-file spec.md/.test(calls), `the existing artifact was not edited by number:\n${calls}`);
	assert(!/issue artifact create/.test(calls), `a second copy was created:\n${calls}`);
	assert(/updated spec as artifact "spec" on issue 268/.test(out.stdout), `the report must say updated:\n${out.stdout}`);
	await rm(dir, { recursive: true, force: true });
});

await test("an old gh without issue artifacts keeps the comment route", async () => {
	const dir = await makeRepo("records-issue-old", workdir);
	const fake = await fakeArtifactGh("issue-old", { issueCapable: false });
	await writeFile(path.join(dir, "spec.md"), "# Spec\n");
	const out = spawnSync(process.execPath, [path.resolve("scripts/harness.mjs"), "record", "spec", "--issue", "268", "--body-file", "spec.md", "--root", dir], {
		encoding: "utf8",
		env: fake.env,
	});
	equal(out.status, 0, `fallback record failed\n${out.stdout}\n${out.stderr}`);
	const calls = await readFile(fake.log, "utf8");
	assert(/issue comment 268/.test(calls), `the fallback must post a marked comment:\n${calls}`);
	assert(/this gh cannot publish issue artifacts/.test(out.stdout), `the fallback must name the reason:\n${out.stdout}`);
	await rm(dir, { recursive: true, force: true });
});

await test("--commit is refused on an issue record", async () => {
	const dir = await makeRepo("records-issue-commit", workdir);
	const fake = await fakeArtifactGh("issue-commit");
	await writeFile(path.join(dir, "spec.md"), "# Spec\n");
	const out = spawnSync(process.execPath, [path.resolve("scripts/harness.mjs"), "record", "spec", "--issue", "268", "--body-file", "spec.md", "--commit", "0123456789abcdef0123456789abcdef01234567", "--root", dir], {
		encoding: "utf8",
		env: fake.env,
	});
	equal(out.status, 2, `--commit on an issue must be a usage error\n${out.stdout}\n${out.stderr}`);
	assert(/not pinned to a commit/.test(out.stderr), `the refusal must say why:\n${out.stderr}`);
	await rm(dir, { recursive: true, force: true });
});

await test("a duplicated issue artifact name is reported", async () => {
	const dir = await makeRepo("records-issue-dup", workdir);
	const fake = await fakeArtifactGh("issue-dup");
	await writeFile(fake.state, JSON.stringify([{ number: 1, name: "spec" }, { number: 2, name: "spec" }]));
	await writeFile(path.join(dir, "spec.md"), "# Spec\n");
	const out = spawnSync(process.execPath, [path.resolve("scripts/harness.mjs"), "record", "spec", "--issue", "268", "--body-file", "spec.md", "--root", dir], {
		encoding: "utf8",
		env: fake.env,
	});
	equal(out.status, 1, `two artifacts with one name must fail the record\n${out.stdout}\n${out.stderr}`);
	assert(/holds 2 artifacts named "spec"/.test(out.stderr), `the duplicate must be named:\n${out.stderr}`);
	await rm(dir, { recursive: true, force: true });
});

await test("adding a script keeps the file's own formatting", async () => {
	const dir = await makeRepo("json-format", workdir);
	const four = `${JSON.stringify(
		{ name: "sample-plugin", version: "0.0.0", scripts: { build: "node esbuild.config.mjs" }, devDependencies: {} },
		null,
		4,
	)}\n`;
	await writeFile(path.join(dir, "package.json"), four);
	const out = run(["init", "--apply", "--root", dir]);
	equal(out.code, 0, `init --apply failed:\n${out.stdout}\n${out.stderr}`);
	const after = await readFile(path.join(dir, "package.json"), "utf8");
	assert(after.startsWith('{\n    "name"'), `4-space indentation was rewritten:\n${after.slice(0, 80)}`);
	assert(after.includes('        "harness:record"'), `script not added at the file's indent:\n${after}`);
	assert(!after.includes("	"), "the rewrite must not introduce tabs");
	assert(after.split("\n").length > four.split("\n").length, "the scripts block grew");
	// Every script the install adds must land at the file's own indent, and the
	// key before it must still be there: a rewrite that drops an entry is the
	// bug this case exists for.
	for (const key of ["test:unit", "harness:audit", "harness:review", "harness:record"]) {
		assert(after.includes(`        "${key}"`), `${key} missing or misindented:\n${after}`);
	}
	assert(after.includes('"build"'), "the original entry was dropped");
	await rm(dir, { recursive: true, force: true });
});

// --- summary --------------------------------------------------------------

const failed = results.filter((entry) => entry.status === "fail");
const skipped = results.filter((entry) => entry.status === "skip");
const passed = results.filter((entry) => entry.status === "pass");

console.log(`\n${passed.length} passed, ${failed.length} failed, ${skipped.length} skipped`);
if (failed.length > 0) {
	for (const entry of failed) console.error(`  FAILED: ${entry.label}`);
	process.exitCode = 1;
}
if (skipped.length > 0) {
	console.log("  (skips are not passes — rerun with --deps <node_modules> to execute the generated runner)");
}
