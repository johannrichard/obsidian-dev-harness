# Troubleshooting

Symptom → cause → fix. The BRAT harness build hit every entry; none is
hypothetical.

## The suite lies to you

**"All checks passed" but a visible error is on screen.**
`dev:console` needs `dev:debug on`, and lines are prefixed `HH:MM:SS [ERROR] …`.
A check for `Error:` never matches. Parse `[LEVEL]` (the shipped runner does).

**A test file is listed as passing but contains no assertions.**
esbuild drops unused TS imports, and `node --test` treats a file with no cases —
or a lone `describe()` with an empty body — as one passing file. The shipped
runner therefore runs **each bundle separately** and fails any bundle with zero
passing tests. If you replace the runner, keep that property: a whole-suite
count cannot see an empty file hiding behind its neighbours.

**`npm run test:unit` exits 0 with "No test files found".**
It should exit 1. Check that the runner's `unitDir` matches reality and that the
glob is recursive.

**E2E passes, but it is testing the wrong vault.**
`vault=` must be the first CLI argument, and a stale build may be installed.
Print the resolved vault path and the loaded `manifest.version` at the top of
every run (the runner does both).

## E2E will not start

**`Debugger not attached`** from every `dev:*` command → call `dev:debug on`
first.

**`plugin:reload` prints `Error: Plugin not found`** → the plugin id in
`manifest.json` does not match the folder in `.obsidian/plugins/`. The folder
name must equal the id.

**Reload reports success but the old code runs** → the plugin directory is a
symlink to `build/` and the copy wrote through it, or the build wrote elsewhere.
Resolve with `realpath` and verify `manifest.version` after reload.

**The vault cannot be found by name** → the official CLI only addresses
*registered* vaults. Register it (the harness edits `obsidian.json` with a
backup), or open it by path via `obsidian://open?path=…`.

**Everything hangs** → Obsidian is not running, or the CLI is not enabled
(Settings → General → CLI). Preflight fails fast with a message instead of
hanging.

**Every call returns empty and the app is running.** Obsidian is waiting on a
modal and its CLI bridge answers nothing until someone clicks. Dismiss it, or
quit and reopen Obsidian. The harness cannot fix this: `switchTo()` bounds the
URI launch (15 s) and every probe (10 s) precisely so it reports a timeout
instead of hanging.

**The modal reads "Vault not found — Unable to find a vault for the URL".**
Obsidian reads `obsidian.json` **only at launch** and matches
`obsidian://open?path=…` against that in-memory list. A vault registered on disk
while the app runs stays invisible: `obsidian vaults` lists the old set, the URI
for the new path raises this modal, and the modal blocks every later CLI call.
`obsidian restart` reloads the registry, and `odh-vault` now runs it after
registering a vault and after deregistering one. Any tool that creates vaults
while Obsidian is open hits the same wall — the fix is to restart, not to retry.

**The run stops at `vault: ephemeral` and never prints a check.** The configured
`build.script` is a watch build: `esbuild.context()` plus `context.watch()` never
returns. Point it at a one-shot script (`build:beta`, `build:main`, `build`).
Detection now prefers those over `build:dev`, and the runner kills a build after
five minutes with that message.

**A fresh vault loads no plugins.** A vault created from scratch starts in
restricted mode: `community-plugins.json` is ignored and the plugin never reaches
`app.plugins`. Turn it off before enabling anything (`plugins:restrict off`), and
wait for the reload it triggers — during that window the CLI knows no commands
and answers `Command "dev:console" not found`.

**`dev:console` says "Debugger not attached".** Capture runs only while
`dev:debug on` holds a CDP session. Attaching does not freeze the app — an
uncaught async throw while attached leaves `eval` answering in milliseconds —
so attach before the load you want to observe and detach when the run ends. If
the command is missing entirely (an older build), report the console checks as
**skipped**; never let an empty buffer pass for a clean console.

**The console buffer holds the CLI's own traffic.** Every call logs `Received
CLI command {…}`, and an empty buffer reads `No console messages captured.`
Both land as unclassified lines and fail a naive assertion; filter them in the
parser, not in each check.

**The curl install fetches the old script.** `raw.githubusercontent.com/<ref>/`
caches for minutes after a push, so a fix to `install.sh` can lag on `main`. A
tag ref never changes, which is why a pinned URL (`/v1.6.1/install.sh`) is the
right form for reproducible installs; release assets 404 after a `--clobber`
re-upload, so do not depend on them for the installer.

**A second run stalls with `app busy?`.** Obsidian is one app instance: a
fixture probe, a vault create, or a second suite run holds it, and the waiting
call times out (`obsidian eval did not answer within 60s (app busy?)`) or reads
a modal the other run opened. Serialise every run, including throwaway ones, and
clear their vaults before starting the real suite.

**A prompt under `script` looks like it works.** `script -q /dev/null cmd` gives
the child a pty but does not pass piped stdin to its `read`: the child echoes the
typed line, `read` times out, and the code takes its no-answer path. A run that
"passed" that way proved nothing about the yes branch. Drive an interactive
branch through a real pty (start it in a pty session, then write the answer), or
test the decision function separately and say which you did.

**The selftest is green locally and red on the runner.** Something in it reads
state that only a developer machine has — `obsidian.json`, a vault root under
`$HOME`, an installed Obsidian. `HOME=/tmp/empty-home node
scripts/selftest.mjs --deps <node_modules>` reproduces the runner; fix the tool
so a machine that never launched Obsidian still completes, rather than skipping
the case. Cleanup (`destroy`) is the usual offender: nothing is registered
there, so nothing needs deregistering, and the directory can still go.

## Isolation, not restoration

The harness has no restore path on purpose: it never writes into a vault it did
not create, so there is nothing to restore. Do not reintroduce one — Obsidian
writes to a vault during a run (`workspace.json`, indexes,
caches), so "restore" is a race that can corrupt the vault silently.

**A vault cannot be opened, reset or deleted.** `assertManagedVault()` refused
it: either the path is outside the harness root
(`~/Library/Application Support/obsidian-dev-harness/vaults` on macOS), or the
`.obsidian/odh-test-vault.json` marker is missing. Both are correct refusals — a
real vault, or a lookalike someone dropped under the root. There is no
`--force` for this; recreate the vault with `create`.

**`a different vault is also named …`** — two vaults share a basename, and the
registry lookup matches the exact resolved path inside the root. Rename the test
vault (`e2e.ephemeralName`); never point the tool at the other one.

**The user's Obsidian is left showing a vault that no longer exists.** `destroy`
switches back to the most recently used vault *outside* the harness root before
deregistering and deleting, and refuses if it cannot. If it refused, the vault
is still registered and intact: close Obsidian or register another vault, then
rerun. Never delete the directory by hand while Obsidian has it open.

**The vault registry looks wrong after a crash.** Each mutation writes a unique
timestamped backup into the harness base directory (`~/Library/Application
Support/obsidian-dev-harness/registry-backups/` on macOS, `%LOCALAPPDATA%` on
Windows, `$XDG_STATE_HOME` on Linux) and writes atomically via temp-file +
rename. Restore the newest backup only after checking its `vaults` keys — the
file is shared with every other vault on the machine, so a wrong restore
silently detaches the user's real vaults.

## Flakes

**Settings tab assertions flake.** The tab registers asynchronously after
`loadSettings()`; `openTabById` silently does nothing until then. Poll on
`app.setting.activeTab.id`.

**Toggle assertions flake.** `saveSettings()` is async and debounced by
Obsidian. Wait for `data.json` to change (`poll` on file content), not a fixed
sleep.

**A different plugin's warning shows up in your console check.** Scope the check
to levels and messages you own, or run in an ephemeral vault where only your
plugin exists.

## Repo-level

**`npm ci` fails on an old npm.** Pin the CI Node version (22 or 24) and use the
lockfile the repo actually has. Do not "fix" it by deleting the lockfile.

**TypeScript errors in the tests.** Tests are outside the plugin's `src`
program; either exclude `tests/` from `tsconfig.json` or add `@types/node` to
the typecheck. The harness's generated test avoids globals so it typechecks
either way.

**Lint fails on generated files.** Add `tests/`, `scripts/` and `.odh/` to the
linter's ignore list; the harness's own files are formatted for itself.

**CI gate fails on a pure refactor.** That is the design: a maintainer applies
`skip-test-check`. If the label is missing in the workflow env, the gate sees no
labels and fails; check `PR_LABELS`.

**`npm run harness:audit` says `template missing from the skill`.** The CLI was
vendored into `.odh/` without its assets, and it resolved `templates/` relative
to the skill directory instead of itself. Vendor the templates next to the CLI
and resolve assets from the script's own directory first: a copied tool that
reads its data from the copy's original location works only on the machine where
it was copied.

**A `--json` mode produces unparseable output.** Something else printed to
stdout — a progress line, a child process inherited with `stdio: "inherit"`, a
"wrote <file>" summary. In JSON mode, every human line must be suppressed and
child output captured into a field; mixing the two silently breaks every caller
that pipes the output into a parser.

**A generated test file fails `npm run typecheck`.** It imports `node:test` /
`node:assert` without `@types/node`, or uses a mock-only global. Either exclude
the test tree from the plugin's `tsconfig.json` or add the types; cast polyfilled
members (`.contains()`) rather than declaring them globally, so a mock cannot
leak types into `src/`.
