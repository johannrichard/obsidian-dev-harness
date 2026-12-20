#!/usr/bin/env node
/**
 * Keep the skill copy and the published repository in step.
 *
 * The repository is canonical and the skill directory is a copy; this script is
 * the only thing that makes that sentence true. It compares every file under the
 * skill against the repository clone, reports the ones that differ or are
 * missing, and copies the skill over the clone unless asked to only check.
 *
 * Repo-only files (README.md, LICENSE, install.sh) are expected and reported as
 * information, not as drift: nothing in the skill may be absent from the repo,
 * but the repo may say things the skill has no business saying.
 *
 * Usage:
 *   node scripts/sync-repo.mjs --check [repo-dir]
 *   node scripts/sync-repo.mjs [repo-dir]
 *
 * The repo directory comes from the argument, then ODH_REPO_SYNC_DIR, then the
 * harness clone under the scratch cache.
 */

import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const SKIP = new Set(["node_modules", ".git"]);
const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const repoArg = args.find((a) => !a.startsWith("--"));
const repoDir =
	repoArg ||
	process.env.ODH_REPO_SYNC_DIR ||
	path.join(os.homedir(), ".hermes", "cache", "scratch", "odh-repo");
const skillDir = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

async function walk(dir, prefix = "") {
	const out = [];
	for (const entry of await readdir(dir, { withFileTypes: true })) {
		if (SKIP.has(entry.name)) continue;
		const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isDirectory()) out.push(...(await walk(path.join(dir, entry.name), rel)));
		else out.push(rel);
	}
	return out.sort();
}

const skillFiles = await walk(skillDir);
const repoFiles = await walk(repoDir);
const repoSet = new Set(repoFiles);

const missing = [];
const different = [];
for (const rel of skillFiles) {
	if (!repoSet.has(rel)) {
		missing.push(rel);
		continue;
	}
	const a = await readFile(path.join(skillDir, rel));
	const b = await readFile(path.join(repoDir, rel));
	if (!a.equals(b)) different.push(rel);
}
const repoOnly = repoFiles.filter((rel) => !skillFiles.includes(rel));

for (const rel of repoOnly) console.log(`info   ${rel} (repo only)`);

if (!missing.length && !different.length) {
	console.log(`in step: ${skillFiles.length} files match ${repoDir}`);
	process.exit(0);
}

for (const rel of missing) console.log(`missing in repo  ${rel}`);
for (const rel of different) console.log(`differs          ${rel}`);

if (checkOnly) {
	console.log(
		`\n${missing.length + different.length} file(s) out of step. ` +
			"Run this script without --check to copy the skill over the repo.",
	);
	process.exit(1);
}

for (const rel of [...missing, ...different]) {
	const dest = path.join(repoDir, rel);
	await mkdir(path.dirname(dest), { recursive: true });
	await writeFile(dest, await readFile(path.join(skillDir, rel)));
	console.log(`copied           ${rel}`);
}
console.log(`\n${missing.length + different.length} file(s) copied to ${repoDir}`);
