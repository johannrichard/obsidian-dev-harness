#!/usr/bin/env node
/**
 * forensics.mjs — harvest Obsidian-plugin learnings from past agent sessions.
 *
 * The harness improves by absorbing what actually broke in real projects. This
 * script collects that raw material and nothing more: it reads the Hermes
 * message store and the Copilot CLI session store **read-only**, filters for
 * Obsidian-plugin work since the last run, and writes a Markdown digest for a
 * human (or an agent) to review.
 *
 * It never edits the skill, never advances silently past material it could not
 * read, and never writes to either store. Turning a digest into skill changes
 * stays a deliberate act — see references/forensics.md.
 *
 *   node scripts/forensics.mjs                    # everything new since the last run
 *   node scripts/forensics.mjs --days 90          # widen the window
 *   node scripts/forensics.mjs --dry-run          # do not advance the watermark
 *   node scripts/forensics.mjs --json             # machine-readable summary
 *   node scripts/forensics.mjs --hermes-db <p> --copilot-db <p>
 *
 * Exit codes: 0 digest written (even if empty), 2 the tooling is unavailable.
 */
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const option = (name, fallback = null) => {
	const index = argv.indexOf(`--${name}`);
	return index >= 0 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : fallback;
};

const HERMES_DB = path.resolve(option("hermes-db", path.join(os.homedir(), ".hermes", "state.db")));
const COPILOT_DB = path.resolve(option("copilot-db", path.join(os.homedir(), ".copilot", "session-store.db")));
const STATE_DIR = path.resolve(option("state-dir", path.join(os.homedir(), ".hermes", "obsidian-dev-harness")));
const STATE_FILE = path.join(STATE_DIR, "forensics-state.json");
const MAX_ROWS_PER_SESSION = Number(option("per-session", "40"));

// Terms that identify Obsidian-plugin work. These are deliberately *narrow*:
// "plugin", "vault" and "esbuild" appear in ordinary agent chatter all day and
// turn the digest into a transcript of everything. Precision beats recall here,
// because a missed week can be re-swept with --days.
const KEYWORDS = [
	"obsidian",
	"manifest.json",
	"community-plugins",
	"dev:dom",
	"dev:console",
	"plugin:reload",
	"brat",
];

// A session is only an episode worth reading if it is *about* Obsidian work,
// not a session that happens to mention a vault once.
const MIN_HITS_PER_SESSION = 2;

// Rows from tools that only ever quote other content: never a finding.
const NOISE_TOOLS = new Set(["skill_view", "tool_search", "tool_describe", "tool_call", "session_search"]);

const SIGNAL = /\b(error|failed|failure|timeout|timed out|refus|denied|regress|flake|flaky|crash|caveat|gotcha|workaround|deprecat|breaking)\b/i;

function die(message) {
	console.error(`forensics: ${message}`);
	process.exit(2);
}

const haveSqlite = spawnSync("sqlite3", ["--version"], { encoding: "utf8" });
if (haveSqlite.status !== 0) {
	die("sqlite3 is not on PATH; install it (macOS ships one) and rerun. No store was modified.");
}

/** Read-only query. -readonly is the guarantee, not a convention. */
function query(db, sql) {
	const result = spawnSync("sqlite3", ["-readonly", "-json", db, sql], {
		encoding: "utf8",
		maxBuffer: 256 * 1024 * 1024,
	});
	if (result.status !== 0) {
		return { error: (result.stderr || "").trim().split("\n").slice(-1)[0] || `sqlite3 exited ${result.status}` };
	}
	const text = (result.stdout || "").trim();
	if (!text) return { rows: [] };
	try {
		return { rows: JSON.parse(text) };
	} catch (error) {
		return { error: `could not parse sqlite3 output: ${error.message}` };
	}
}

const sqlLiteral = (value) => `'${String(value).replace(/'/g, "''")}'`;

async function readState() {
	try {
		return JSON.parse(await readFile(STATE_FILE, "utf8"));
	} catch {
		return {};
	}
}

const state = await readState();
const days = Number(option("days", "90"));
const sinceDefault = new Date(Date.now() - days * 86_400_000).toISOString();
const since = option("since", state.since ?? sinceDefault);
const sinceEpoch = Math.floor(new Date(since).getTime() / 1000);
if (!Number.isFinite(sinceEpoch)) die(`could not parse --since "${since}"`);

const likeClause = KEYWORDS.map((word) => `lower(coalesce(m.content,'') || ' ' || coalesce(m.tool_calls,'') || ' ' || coalesce(m.tool_name,'')) LIKE '%${word}%'`).join(" OR ");

const hermes = query(
	HERMES_DB,
	`SELECT m.id, m.session_id, m.role, m.tool_name, m.timestamp,
	        substr(coalesce(m.content,''), 1, 4000) AS content,
	        substr(coalesce(m.tool_calls,''), 1, 1200) AS tool_calls
	   FROM messages m
	  WHERE m.timestamp >= ${sinceEpoch} AND (${likeClause})
	  ORDER BY m.id ASC`,
);

const copilot = flag("no-copilot")
	? { rows: [] }
	: query(
			COPILOT_DB,
			`SELECT t.id, t.session_id, s.cwd, t.timestamp,
			        substr(t.user_message,1,3000) AS user_message,
			        substr(t.assistant_response,1,4000) AS assistant_response
			   FROM turns t JOIN sessions s ON s.id = t.session_id
			  WHERE t.timestamp >= ${sqlLiteral(since)}
			    AND (lower(coalesce(t.user_message,'') || ' ' || coalesce(t.assistant_response,'')) LIKE '%obsidian%'
			      OR lower(coalesce(t.user_message,'') || ' ' || coalesce(t.assistant_response,'')) LIKE '%plugin%')
			  ORDER BY t.timestamp ASC`,
		);

const problems = [];
if (hermes.error) problems.push(`Hermes store unreadable (${HERMES_DB}): ${hermes.error}`);
if (copilot.error) problems.push(`Copilot store unreadable (${COPILOT_DB}): ${copilot.error}`);

const hermesRows = hermes.rows ?? [];
const copilotRows = copilot.rows ?? [];

const hitCount = (text) => KEYWORDS.filter((word) => String(text ?? "").toLowerCase().includes(word)).length;

// Group into episodes: one per session, with only the lines a reviewer needs.
const sessions = new Map();
for (const row of hermesRows) {
	if (!sessions.has(row.session_id)) sessions.set(row.session_id, { source: "hermes", lines: [], user: 0, signals: 0, hits: 0, strong: 0 });
	const entry = sessions.get(row.session_id);
	entry.lines.push(row);
	entry.hits++;
	if (hitCount(row.content) > 0) entry.strong++;
	if (row.role === "user") entry.user++;
	if (SIGNAL.test(row.content ?? "")) entry.signals++;
}
// Drop sessions that merely brushed a keyword.
for (const [id, entry] of sessions) {
	if (entry.strong < MIN_HITS_PER_SESSION) sessions.delete(id);
}

const copilotSessions = new Map();
for (const row of copilotRows) {
	const key = row.session_id;
	if (!copilotSessions.has(key)) copilotSessions.set(key, { source: "copilot", cwd: row.cwd, lines: [], user: 0, signals: 0 });
	const entry = copilotSessions.get(key);
	entry.lines.push(row);
	entry.user++;
	if (SIGNAL.test(`${row.user_message} ${row.assistant_response}`)) entry.signals++;
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const outPath = path.resolve(option("out", path.join(STATE_DIR, `digest-${stamp}.md`)));

function trim(text, length) {
	return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, length);
}

const lines = [];
lines.push(`# Obsidian plugin learnings — digest ${new Date().toISOString().slice(0, 10)}`);
lines.push("");
lines.push(`Window: from \`${since}\` (${days} day default). Sources: Hermes \`${HERMES_DB}\`, Copilot \`${COPILOT_DB}\`.`);
lines.push(`Matched **${hermesRows.length}** Hermes message(s) in ${sessions.size} session(s) and **${copilotRows.length}** Copilot turn(s) in ${copilotSessions.size} session(s).`);
lines.push("");
if (problems.length) {
	lines.push("## Problems reading a store");
	lines.push("");
	for (const problem of problems) lines.push(`- ${problem}`);
	lines.push("");
}
lines.push("## How to use this");
lines.push("");
lines.push("1. Read the `SIGNAL` lines first — they are where a lesson usually hides (an error, a refusal, a timeout, a workaround).");
lines.push("2. A line is a *claim*, not a fact: refresh it against the repo or the CLI before writing it into the skill.");
lines.push("3. Only two outcomes are allowed: a durable rule that goes into `SKILL.md`/`references/`, or a rejected item with a reason. Nothing in between.");
lines.push("4. Bump the template version when a template changes, then run `node scripts/selftest.mjs`.");
lines.push("");

if (sessions.size === 0 && copilotSessions.size === 0) {
	lines.push("_No new Obsidian-plugin material in this window._");
}

for (const [sessionId, entry] of sessions) {
	lines.push(`## Hermes ${sessionId}`);
	lines.push("");
	lines.push(`${entry.lines.length} message(s), ${entry.user} from the user, ${entry.signals} with a failure signal.`);
	lines.push("");
	let shown = 0;
	for (const row of entry.lines) {
		if (shown >= MAX_ROWS_PER_SESSION) {
			lines.push(`… ${entry.lines.length - shown} more message(s) in this session (raise --per-session).`);
			break;
		}
		const signal = SIGNAL.test(row.content ?? "");
		const isNoiseTool = NOISE_TOOLS.has(row.tool_name ?? "");
		const mentionsObsidian = hitCount(row.content) > 0;
		if (row.role === "user") {
			lines.push(`- **user**: ${trim(row.content, 300)}`);
		} else if (!isNoiseTool && signal && mentionsObsidian) {
			lines.push(`- **signal** (${row.tool_name ?? "assistant"}): ${trim(row.content, 400)}`);
		} else {
			continue; // routine prose, and tool rows that only quote other content
		}
		shown++;
	}
	lines.push("");
}

for (const [sessionId, entry] of copilotSessions) {
	lines.push(`## Copilot ${sessionId} (cwd: \`${entry.cwd ?? "?"}\`)`);
	lines.push("");
	lines.push(`${entry.lines.length} turn(s), ${entry.signals} with a failure signal.`);
	lines.push("");
	for (const row of entry.lines.slice(0, MAX_ROWS_PER_SESSION)) {
		lines.push(`- **user**: ${trim(row.user_message, 300)}`);
		const answer = trim(row.assistant_response, 600);
		if (answer) lines.push(`  - assistant: ${answer}`);
	}
	if (entry.lines.length > MAX_ROWS_PER_SESSION) {
		lines.push(`… ${entry.lines.length - MAX_ROWS_PER_SESSION} more turn(s).`);
	}
	lines.push("");
}

if (flag("json")) {
	console.log(
		JSON.stringify(
			{
				out: outPath,
				since,
				hermes: { messages: hermesRows.length, sessions: sessions.size },
				copilot: { turns: copilotRows.length, sessions: copilotSessions.size },
				problems,
			},
			null,
			2,
		),
	);
} else {
	console.log(`forensics: ${hermesRows.length} Hermes message(s) in ${sessions.size} session(s), ` +
		`${copilotRows.length} Copilot turn(s) in ${copilotSessions.size} session(s)`);
	for (const problem of problems) console.log(`  problem: ${problem}`);
}

if (hermesRows.length === 0 && copilotRows.length === 0 && problems.length > 0) {
	console.error("forensics: refusing to advance the watermark — a store could not be read.");
	process.exitCode = 2;
} else {
	await mkdir(path.dirname(outPath), { recursive: true });
	await writeFile(outPath, lines.join("\n"));
	if (!flag("json")) console.log(`digest: ${outPath}`);
	if (!flag("dry-run")) {
		await mkdir(STATE_DIR, { recursive: true });
		await writeFile(
			STATE_FILE,
			`${JSON.stringify({ since: new Date().toISOString(), lastDigest: outPath, lastHermesId: hermesRows.at(-1)?.id ?? null, lastCopilotTurn: copilotRows.at(-1)?.id ?? null }, null, 2)}\n`,
		);
	}
}
