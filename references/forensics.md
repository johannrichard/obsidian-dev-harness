# Forensics: absorbing new learnings, on purpose

The harness is only as good as the failures it has already seen. New ones appear
in real work — in this Hermes profile, in Copilot sessions, in whatever agent the
user tried last month. This is the mechanism for collecting them.

**It is a deliberate step, never a background job.** Run it when you are about to
change the skill (a bug report, a new plugin, a template edit), or when the user
says "what have we learned since?". Automating it would mean the skill silently
drifts, and a skill that changes without a review has no more authority than a
guess.

## Run it

```bash
node scripts/forensics.mjs                    # new material since the last run
node scripts/forensics.mjs --days 90          # widen the window (first run default)
node scripts/forensics.mjs --dry-run          # read without advancing the watermark
node scripts/forensics.mjs --json             # counts + digest path, for scripts
node scripts/forensics.mjs --no-copilot       # Hermes only
```

Output: a Markdown digest at `~/.hermes/obsidian-dev-harness/digest-<stamp>.md`
plus a one-line summary. State (`since`, last digest, last ids) lives in
`~/.hermes/obsidian-dev-harness/forensics-state.json`.

Both stores are opened with `sqlite3 -readonly`. If a store cannot be read, the
run writes the digest it could produce, reports the problem, and **refuses to
advance the watermark** so the material is not lost.

## Read the digest in this order

1. **`**signal**` lines** — anything containing error, failed, timeout, refused,
   regression, flake, crash, caveat, workaround, deprecated, breaking. That is
   where a lesson usually hides.
2. **User messages** — the constraints people state in their own words ("never
   touch an existing vault") are the highest-value content in the store, and they
   are the ones an agent's summary drops.
3. **Tool rows around a signal** — the command and its output, not the assistant's
   prose about it. A turn ending "done, no errors" can sit directly after a
   `[Command timed out after 180s]`.

Skip routine assistant prose. It is the most plentiful text in the store and the
least informative.

## Turning a line into a rule

For each candidate, in this order:

1. **Re-check it.** Re-run the command, open the file, read the CLI help. A
   transcript line is a claim; the skill may only contain facts you reproduced.
2. **Classify it.** One of:
   - **rule** — a durable constraint (a CLI quirk, an ordering requirement, a
     forbidden action). Goes into `SKILL.md` under Pitfalls/Hard rules if it is
     short, or `references/` if it needs explanation.
   - **template change** — the generated harness is wrong. Edit the template,
     bump its `@odh:template … v<n>` header, add or update a selftest case.
   - **reject** — recorded with a reason in the commit message, not in the skill.
     "It happened once and we cannot reproduce it" is a valid reject.
3. **Prefer the smallest home.** A one-line pitfall beats a paragraph; a
   reference file beats a longer SKILL.md; a test beats a warning, because the
   test fails loudly and the warning is merely read.
4. **Do not restate the transcript.** Write the rule in the imperative with the
   reason attached — "poll the settings tab; it registers asynchronously" — not
   "we saw a flake once".
5. **Bump the version and run the suite.**
   `node scripts/selftest.mjs --deps <node_modules>` must stay green, and a
   behaviour change needs a case that fails without it.

## Cadence

- **Always** before editing a template or a hard rule — the new rule may already
  exist, and the digest tells you how it was learned.
- **Always** after a session where something in a real plugin repo went wrong.
- **Monthly** otherwise: `--days 35` catches anything that accumulated.
- **Never** on a timer. If the user asks for a scheduled reminder, schedule the
  *reminder*, not the run.

## Known limits

- Copilot's store only holds what that CLI logged; sessions in the IDE or on the
  web are not there. Zero copilot turns usually means "no plugin work in that
  window", not "the store is broken" — check the window before concluding.
- The keyword filter is deliberately **narrow** (`obsidian`, `manifest.json`,
  `community-plugins`, `dev:dom`, `dev:console`, `plugin:reload`, `brat`) and a
  session is only reported if it is *about* Obsidian work, not merely mentioning
  it. "plugin", "vault" and "esbuild" were removed as keywords: in this profile
  they match ordinary chatter. If a sweep looks empty, widen with `--days` rather
  than adding loose keywords — a digest you stop reading is worse than none.
- Digests contain whatever was in the transcripts. Do not paste a digest into a
  commit, an issue, or a chat: it may carry paths and private context. Quote the
  rule you derived, not the material.
- This is not a substitute for `session-history-forensics` when the question is
  "what did that one session do?" — that skill has the full procedure (compaction
  summaries, turn digests, schema details). Forensics here is the sweep; that
  skill is the microscope.
