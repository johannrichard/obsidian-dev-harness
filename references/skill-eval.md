# How this skill tests itself

A harness that has never been run is decoration. This skill ships executable
tests for its own product (the generated harness) and keeps them honest about
what was actually executed.

## Run it

```bash
node scripts/selftest.mjs                                   # structural
node scripts/selftest.mjs --deps /path/to/node_modules      # + real execution
node scripts/selftest.mjs --keep                            # inspect fixtures
```

`--deps` points at any `node_modules` containing `esbuild` (a plugin repo's own
`node_modules` is fine — it is symlinked, not copied). Without it, the seven
execution cases report **SKIP**, and the summary prints that skips are not
passes.

## What the cases protect

| Group | What it pins down |
|---|---|
| detect | plugin recognition, build script/artifact discovery, `init` vs `upgrade` vs `current`, refusing a non-plugin |
| audit | required vs optional gaps, exit codes |
| init | dry run writes nothing; apply installs everything; `package.json` scripts added without touching existing ones; state file; AGENTS markers; idempotency (second apply = zero writes, no `.odh-bak`) |
| upgrade | outdated managed file detected, replaced with a backup; developer-owned mock and tests untouched; AGENTS block appended without losing hand-written content; no duplicate blocks |
| generated harness executes | the produced runner runs the fixture tests green; a failing test turns it red; text filters match filenames; colliding paths stay distinct; test-like text and empty bundles fail; an unresolvable import fails loudly |
| generated files are structurally sound | each generated `.mjs` parses; e2e carries its guards (vault refusal, realpath, console parsing, restore) |
| PR test gate | fails source-only change, passes with a test, passes on waiver label, ignores docs |
| ephemeral / persistent vault | vault created under the harness root (never in the repo); exactly one plugin, no themes; marker written; seed copies content but never `.obsidian`; persistent reuse keeps accumulated data; `reset --content` wipes notes and keeps config; a lookalike directory without the marker is refused by open/reset/destroy; `--no-register` leaves the user's Obsidian untouched; destroy removes the vault |

The last row is why `--no-register` exists: the selftest must never mutate the
user's Obsidian configuration, and there is an assertion that checks the real
`obsidian.json` for the fixture vault name.

## Adding a case

1. Add it inside the fixture that can express it (`bare`, `partial`), or make a
   new fixture in `makeRepo`.
2. Assert on files and on process exit codes, not on log wording where you can
   avoid it.
3. If the case needs a live app, do not add it here: it belongs in a real repo's
   `tests/e2e/checks/`, with a human watching.

## Upgrading the skill itself

The templates carry `@odh:template <path> v<n>` headers; `harness.mjs` reads the
shipped version from the template and the installed version from the repo.

When you change a template:

1. Bump the `v<n>` in the template header.
2. `node scripts/selftest.mjs --deps …` must stay green — the upgrade case pins
   the replace-with-backup behaviour.
3. `node scripts/harness.mjs upgrade` in a real repo must show the file as
   outdated, and `--apply` must replace it while leaving non-managed files alone.
4. If the change alters **behaviour** (not just wording), add a selftest case
   first. A template edit without a case is an unverified edit.
5. Changing a **default** turns existing cases red, because the cases pin the old
   default. Grep the selftest for the value you just changed (`ephemeral`,
   `build:dev`, an option name) and update every assertion that encoded it in the
   same change, with a message naming the behaviour the case now protects. Left
   red, the next session reads a broken selftest as a broken skill.

The templates are the skill's real surface: a repo carries a copy of the files
forever, so a regression there is shipped to every repo that ran `init`.

## What is deliberately not tested here

- A real vault switch and a real plugin reload — needs desktop Obsidian and a
  human; it is exercised by running `npm run test:e2e` in a real repo.
- Obsidian version-specific DOM — changes between releases and is the repo's
  problem, not the harness's.
- Network paths — the generated e2e runner keeps them behind `--network` on
  purpose.

## Known limits

- The selftest runs on the machine it ships on. Absolute vault-registry paths
  are platform-branched (`darwin`/`win32`/linux) but only the macOS branch has
  been exercised.
- The fixture `node_modules` is a symlink; a project with a broken/hoisted
  install may resolve `esbuild` differently than the fixture does.
