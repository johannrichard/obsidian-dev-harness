---
name: obsidian-dev-harness
version: 1.9.11
author: Johann Richard
license: MIT
description: Use when setting up or upgrading an Obsidian test harness.
metadata:
  hermes:
    tags: [obsidian, testing, tdd, e2e, ci, harness]
    related_skills: [test-driven-development, webapp-testing, session-history-forensics]
---

# Obsidian Dev Harness

Give an existing Obsidian plugin repo a two-layer test harness that AI-assisted
work can be trusted against: headless unit tests, live-app e2e against a
disposable vault, a CI gate that refuses untested source changes, and a two-gate
specification and TDD policy in `AGENTS.md`. Works on a repo with no tests and on
a repo that already has a harness (it upgrades only what it owns).

## When to use

- "Set up tests for this plugin" / "this repo has no test harness".
- "Make the tests trustworthy for agent-written code".
- A plugin repo where `main.js` is built but nothing is verified, or where e2e
  runs against a shared sandbox vault cluttered with other plugins.
- Before a wave of AI-assisted contributions, so the gate exists first.

## Where it lives

The harness is published at
[johannrichard/obsidian-dev-harness](https://github.com/johannrichard/obsidian-dev-harness)
under MIT, and this skill is a copy of that repository. The skill working
copy, a local clone, and the last release tag drift in both directions: the
skill may hold unreleased work while the clone or tag is stale. Before
upgrading a consumer repo, decide which copy drives it — normally the latest
released tag whose selftest is green — and confirm with `HARNESS_VERSION` and
`node scripts/selftest.mjs --deps <repo>/node_modules`. A skill copy that is
ahead of the released tag with a failing selftest is work in progress, not a
release; use the tag or wait until its selftest passes.

A repo gets the harness one of two ways, neither through npm:

```bash
# install into the current repo, pinned or not
curl -fsSL https://raw.githubusercontent.com/johannrichard/obsidian-dev-harness/main/install.sh | bash -s -- init --apply
ODH_REF=v1.6.1 curl -fsSL https://raw.githubusercontent.com/johannrichard/obsidian-dev-harness/v1.6.1/install.sh | bash -s -- init --apply
```

If a repo already carries `npm run harness:audit` but no `.odh/`, the shim at
`scripts/odh.mjs` prints that command instead of a module error, and
`node scripts/odh.mjs audit --fetch` installs and reruns in one step. Use the
skill's own scripts (`scripts/harness.mjs`) only when working offline or before
a release.

## Working on the harness itself

`AGENTS.md` at the repository root is authoritative for the harness itself. It
applies the plugin policy's Gate 1, Gate 2, SC, KT, RED stop and verification
record, and adds no second definition of those terms.
`templates/AGENTS-testing.block.md` remains authoritative for plugin repos.

The harness repository has no `manifest.json`, so `harness init` and
`harness upgrade` refuse to run in it and no managed block can be installed for
it. Policy changes go straight into `AGENTS.md`.

The harness has two test layers. `scripts/selftest.mjs` builds throwaway plugin
repos and runs the CLI against them. Template tests install the template into a
fixture and assert the resulting files or execute the installed copy. A named
selftest case is a KT. A template change is a behaviour change: give it an SC
and a test that fails first. Publish the spec and key-test mapping on the issue
and the verification record on the pull request, pinned to the tested commit.
`CONTRIBUTING.md` carries the contributor workflow.

## Publishing a release

The skill and the public repository are the same files. A change that ships into
repos ships twice, so cut a release rather than pushing to `main` and hoping:

1. Make and test the change in the skill (selftest green, execution cases not
   skipped). Edit the skill copy under `~/.hermes/skills/obsidian-dev-harness`
   first; a fresh clone can lag it. Run
   `node scripts/sync-repo.mjs --check <clone>` before editing so drift is
   visible and treated as part of the change.
2. Mirror into the repository with the check, not by memory:
   `node scripts/sync-repo.mjs --check` names every file out of step and exits 1;
   `node scripts/sync-repo.mjs` copies the skill over the clone. It covers
   `scripts/`, `templates/`, `references/` and `SKILL.md`; copy
   `templates/install.sh` → `install.sh` by hand, because the repo needs it at its
   root. Repo-only files (`README.md`, `LICENSE`, `install.sh`) print as
   information: edit them in the clone after the sync, because the skill does
   not carry them and may not lack what the skill has. A new create-once piece
   needs three edits: the template file, an entry in `TEMPLATES` in
   `scripts/harness.mjs` (mode `missing`), and its path in the selftest
   `apply installs every piece` list. A changed `AGENTS-testing.block.md` bumps
   its `odh:begin testing v<n>` marker; a changed managed script bumps its
   `@odh:template ... v<n>` header.
3. Bump `HARNESS_VERSION` in `scripts/harness.mjs` **and** `version` in
   `SKILL.md`. They move together; a repo reports the former in `audit`. Write
   commit messages in Conventional Commits form with a GitHub-style emoji
   (`feat: :sparkles: ...`, `fix: :bug: ...`, `docs: :memo: ...`,
   `chore: :wrench: ...`), one purpose per commit.
4. Run the selftest from the clone with real execution:
   `node scripts/selftest.mjs --deps <existing-repo>/node_modules`. Without
   `--deps`, execution cases report `SKIP` and prove nothing new.
5. Tag and release, then verify what a stranger gets: install from a **raw tag
   URL** (the pinned form above) into a fresh throwaway fixture plugin repo, then
   delete `.odh/` and run `node scripts/odh.mjs audit --fetch` to prove the
   self-heal path. A fixture built from an older copy carries an older shim and
   cannot test the new URL.
6. `curl` the tag URL and compare its size with the repo file — a mismatch means
   the tag was cut before the last edit.

A turn that began from a background delegation result **cannot** push or create a
release: the approval guard refuses remote writes in unattended turns. Commit and
tag locally, commit the consumer repos' upgrades locally, then say plainly that
the push and the release wait for the user's next turn. Do not retry the push
through another command or tool, and do not describe the release as shipped.

Install is `curl`, never npm, and the URL is a **raw tag ref**. Do **not** serve
the installer from a release asset: an asset re-uploaded with `--clobber` returns
404 at `releases/latest/download/…` while the API still reports it uploaded and
correctly sized. A tag ref is immutable; `main` catches up minutes after a push.
`install.sh` itself pulls the source from
`codeload.github.com/<owner>/<repo>/tar.gz/refs/tags/<ref>` or
`refs/heads/<ref>` — `refs/<ref>` resolves to neither and 404s. Full checklist,
CI matrix and the consumer-workflow step: `references/release-and-ci.md`.

## Procedure

Run from the plugin repo root. Scripts live in this skill's `scripts/`; resolve
`<skill>` as the directory containing this file.

### 1. Audit (never write on the first pass)

```bash
node <skill>/scripts/harness.mjs audit          # human summary, exit 1 on gaps
node <skill>/scripts/harness.mjs audit --json   # machine-readable
```

`audit` reports required and optional pieces, the detected build script and
artifact directory, the plugin id, the unit-test count, and whether the harness
is `init` (absent), `upgrade` (outdated), or `current`. Show the user the gaps
before touching anything.

### 1b. The directory's own review

A plugin in the community directory is scanned on every release, and the result
is public. `review` checks the part a repository controls:

```bash
node <skill>/scripts/harness.mjs review          # static checks
node <skill>/scripts/harness.mjs review --lint   # and run the project's eslint
```

It fails on the things the submission bot rejects and the scanner punishes —
an `eslint-plugin-obsidianmd` below the floor, an ESLint config that cannot run
the current rules, `.odh/` missing from `globalIgnores`, manifest wording,
`main.js` committed — and warns about the rest (attestation, CONTRIBUTING,
all-capital names, deprecated packages). Rules, floor rationale and the
Scorecard's sections: `references/store-review.md`.

### 1c. Where the spec, the plan and the evidence live

Records belong with the change. The harness detects the tracker from the `origin`
remote and installs accordingly (`records` in `.obsidian-dev-harness.json`):

| `records` | Host | Spec and key tests | Verification |
|---|---|---|---|
| `artifacts` | github.com | Markdown artifact on the issue | artifact on the PR, pinned to the commit |
| `tracker` | any other remote | issue body or comment | comment on the merge request |
| `files` | no remote | `docs/specs`, `docs/plans` | `docs/verification` |

Publishing is one command, and it says which route it took:

```bash
node <skill>/scripts/harness.mjs record spec --issue 42 --body-file spec.md
node <skill>/scripts/harness.mjs record verification --pr 77 --body-file v.md --commit <sha>
```

`record` needs GitHub CLI. With `gh extension install github/gh-pr-artifact` it
publishes a named PR artifact, which republishing updates in place. For an
issue target this harness version falls back to a marked comment even when
`gh issue artifact` exists; recent `gh` provides `gh issue artifact
create|edit|list|view` for real issue artifacts, so publish directly with
`gh issue artifact create <issue> --name spec --body-file spec.md`, update with
`gh issue artifact edit <issue> <artifact-number> --body-file spec.md`, and
delete the temporary comment. Without the PR extension it also posts the
Markdown as a comment. Every route keeps **one document per name**: the comment
route writes a marker
(`<!-- odh-record <name> -->`), finds its own comment by that marker, and patches
it, so a spec revised at Gate 2 replaces the first version instead of competing
with it. Two marked comments for one name is a failure, and `record` reports it.
Success is read back, never assumed — the artifact list on one route, the count
of marked comments on the other — and the output distinguishes `published` from
`updated`. `--dry-run` prints the exact `gh` invocation and the route it will
take; check that route against `records` before relying on an issue record
existing as an artifact, because an older `record()` probes only `gh-pr-artifact`
and sends every `--issue` target through the comment fallback. Details and the
preview's limits: `references/work-records.md`.

An approval goes into a record as a **date and nothing else**: no application,
client or device name. The channel an approval came through is not evidence and
it ages badly; the date is the fact that matters. This holds for records written
by hand as much as for `record`.

A dry run describes this machine, not an ideal one: it probes for
`gh-pr-artifact` before choosing a route, so on a bare `gh` it prints the comment
fallback even when the host supports artifacts. Read it as "what would happen
now", and install the extension before concluding the route is unavailable.

The comment fallback fires only when `gh pr-artifact` is missing. If the
extension is installed but `gh pr-artifact publish` prints `failed … Not Found`,
check which repository `gh` resolved before blaming the preview:
`gh repo view --json nameWithOwner`. A clone that keeps a template or fork
remote (for example an `upstream` pointing at the sample plugin) resolves to
that repository, so a numbered call hits a repo that has no such PR. Pass
`-R <owner>/<repo>` to the `gh` command, and export
`GH_REPO=<owner>/<repo>` for `harness record`, which takes no repo flag. When
the repository is right, `Not Found` does mean the Pull request artifacts
feature preview is off for the GitHub account: `record` reports a failed
publish and posts nothing. Run `gh pr-artifact publish <pr> --name <kind>
--body-file <file>` directly to confirm, then enable the preview and retry, or
post the saved body as a PR comment (`gh pr comment <pr> --body-file <file>`)
and say which route was used. Keep the body files until one route succeeds.

A verification record pinned to the tested commit shows under
`gh pr-artifact list <pr> --commit all`, not in the default list once a newer
commit becomes the PR head. The read-back warning `gh reported success but
"<name>" is not in the pull request's artifact list` therefore means the
artifact exists for the older commit; republish it pinned to the new head after
re-running the checks there.

Switching an existing repo from `files` to `artifacts`: publish the spec, key
tests, and verification first, then delete `docs/` (records plus `docs/README.md`)
and update the repository-specific notes in `AGENTS.md` and `CONTRIBUTING.md`
that still point at `docs/`; the managed block only replaces itself.

### 2. Plan, then apply

```bash
node <skill>/scripts/harness.mjs init              # dry run: lists every action
node <skill>/scripts/harness.mjs init --apply      # write
node <skill>/scripts/harness.mjs upgrade --apply   # refresh managed files
```

- `init` and `upgrade` are the same idempotent engine. A second `--apply`
  performs zero writes and prints "nothing to do".
- Files the harness owns carry an `@odh:template <path> v<n>` header and are
  replaced only when the shipped version is newer; the old copy is kept as
  `<file>.odh-bak`.
- The harness **never** overwrites files it does not own: an extended
  `tests/mocks/obsidian.ts`, a hand-written test, or an e2e runner without a
  header is reported as "present but not harness-managed". Pass `--force` only
  when the user explicitly wants the shipped version instead, and name the files
  first: `--force` is not scoped to header files. It overwrites every unmanaged
  piece, so it replaces a repo's own `.github/workflows/pr-tests.yml` and
  `scripts/check-pr-tests.mjs` with the generic templates, losing its branch
  triggers and action versions. If that happened, `git checkout -- <paths>`
  restores them, then re-run `upgrade --apply` without `--force`.
- A repo that already has a harness is not empty. Expect "present but not
  harness-managed" on mature projects, where the local harness usually has
  **more** checks than these templates (extra e2e assertions, a stricter gate).
  Replacing it with the shipped versions is a downgrade: report the differences,
  leave the files alone, and standardise only on request.
- To standardise a repo that already has its own e2e runner, **port before you
  swap**: move its assertions into `tests/e2e/checks/*.mjs` first, check the
  count and the names against the old suite, and only then install the shipped
  runner. A runner swap without the port throws away the only assertions the
  repo had. Method: `references/migrating-e2e.md`.
- Upgrading a repo past the version it vendored means running **this skill's**
  `harness.mjs`. `npm run harness:upgrade` inside the repo executes the repo's own
  copy, which is the old version: it exits 0, prints a success line, and leaves
  `harnessVersion` in `.obsidian-dev-harness.json` unchanged. Read that field
  afterwards, not the exit code.
- `AGENTS.md` is edited only inside `<!-- odh:begin testing vN -->` …
  `<!-- odh:end testing -->`. Everything outside the markers is preserved.
- CI is installed only when `.github/workflows/` exists, or with `--with-ci`.
- After `init --apply`, read `.obsidian-dev-harness.json` before anything else. It
  copies the first competing runner name into `unit.runnerKind` (the runner is
  still `node:test`), defaults `ci.baseBranch` to `main`, and leaves
  `e2e.seed` null. Correct those three for the repo, and check
  `build.artifactDir` when the bundle sits at the repo root. Repos with a dev
  sandbox vault set `e2e.seed: "sandbox"`. Checklist:
  `references/consumer-repo-adoption.md`.
- `upgrade --apply` rewrites the state file, but the values already recorded win
  over detection: `build.script` and `build.artifactDir` keep what the repository
  set, and detection fills only a field the file has none for. Detection reads a
  clean worktree badly — the gitignored `main.js` is absent — which is why the
  order is configured, then detected, then default, and why it reads a rollup
  `output.file` or `output.dir` instead of assuming esbuild. A state file an
  older upgrade already rewrote to `build` does not heal itself: set
  `build.artifactDir` back by hand, run `upgrade --apply`, and confirm it stayed
  where you put it. Read that field, not the exit code, after any upgrade.

### 2b. Local mode: when the repo must stay clean

```bash
node <skill>/scripts/harness.mjs local            # installs outside the repo
node <skill>/scripts/harness.mjs promote --workspace <ws>   # move it in later
```

Use it when the project has not agreed to test scaffolding, when you are working
on a clone you do not own, or when a PR should contain only the feature. Nothing
is written into the repository — the harness lives under
`…/Application Support/obsidian-dev-harness/workspaces/<plugin-id>/` and tests
import the plugin through `@plugin/*`. A second `local` run refreshes the
managed scripts and leaves the mock and the example check alone: they are
written once, so whatever the developer added to them survives. Details:
`references/local-mode.md`.

### 3. Verify for real

```bash
npm run test:unit                          # must be green, no skipped tests
npm run test:e2e                           # live Obsidian, disposable vault
node <skill>/scripts/harness.mjs verify --e2e
```

Report the actual output. A harness that has never run is present, not
installed. When `test:e2e` stalls, re-run with `ODH_TRACE=1`: the
trace prints every CLI call with its duration and names the step that wedged.

A run that hangs on its first live attempt is usually the app, not the harness:
`obsidian vaults` returning empty while the process runs means a modal is
waiting for a click, and no CLI call will answer until someone dismisses it.
Ask the user to clear it or restart Obsidian; do not retry the suite or raise
timeouts.

### 4. Hand over the policy

Point the user at the `## Testing` section now in `AGENTS.md`, at
`CONTRIBUTING.md`, and at `docs/README.md`. Explain the order: approve the spec,
approve the key-test mapping, watch the failing test, then implement.

## What gets installed

| Path | Kind | Purpose |
|---|---|---|
| `scripts/run-unit-tests.mjs` | managed | esbuild + `node:test`, `obsidian` aliased to the mock |
| `tests/mocks/obsidian.ts` | create-once | `requestUrl`, `Notice`, `normalizePath`, `Platform` real; rest bare stubs |
| `tests/unit/harness.test.ts` | create-once | the first green: proves the layer works |
| `tests/e2e/run-obsidian-cli.mjs` | managed | live app: build, install, reload, DOM/persistence checks |
| `scripts/odh.mjs` | managed | shim behind `npm run harness:*`; fetches the harness when `.odh/` is missing |
| `scripts/odh-vault.mjs` | managed | disposable vaults for e2e (see below) |
| `scripts/check-pr-tests.mjs` | managed | fails source changes without tests |
| `.github/workflows/pr-tests.yml` | managed, opt-in | unit suite + the gate on every PR |
| `AGENTS.md` block | managed block | two-gate spec and TDD policy, harness commands |
| `docs/README.md` | create-once | work-record layout: specs, plans, verification |
| `.obsidian-dev-harness.json` | state | plugin id, build script, vault, CI prefixes |

The harness installs no test framework, and it assumes the plugin already has
`esbuild`. A repo built by rollup or tsc alone has none: add it with
`npm i -D esbuild` before the first `npm run test:unit`, or the runner stops
with a setup error. Check `git diff --stat` after any install: an action that
adds one line must not touch a hundred. A `package.json` that comes back
re-indented means the writer re-serialised the file instead of inserting into
it, and a diff larger than the change is a defect to fix in the harness, not
formatting taste to repair by hand in every repo. That writer must locate the
`scripts` object by **brace matching**, not by a regex: a pattern anchored on
`\n}` runs past the closing brace of a single-line object, and a rewrite built
from that capture silently deletes the entry written a moment earlier — the run
reports success and one script is missing. Parse the result before writing it,
and assert in the selftest that a pre-existing key survives.

## Vault lifecycle: test vaults only, never yours

**Hard rule: the harness never writes into a vault it did not create.** No
backup-and-restore of your real vault, no "just this once" mode — a tool cannot
honestly promise to restore a directory while the app writes to it.

| `e2e.vaultMode` | What happens | Use for |
|---|---|---|
| `persistent` (default) | vault kept; content and `data.json` accumulate | plugins whose behaviour needs real, growing content (indexes, caches, mirrors) — and any vault a developer treats as a test bench |
| `ephemeral` (opt-in) | fresh vault per run, deleted afterwards | logic you want proven from zero each time, in a repo that wants no local state |

Test vaults live **outside the repo**, in a directory that exists to be deleted:

| OS | Root |
|---|---|
| macOS | `~/Library/Application Support/obsidian-dev-harness/vaults` |
| Windows | `%LOCALAPPDATA%\obsidian-dev-harness\vaults` |
| Linux | `$XDG_STATE_HOME/obsidian-dev-harness/vaults` |

Override with `ODH_VAULT_ROOT` or `--vault-root` (tests do; so can CI).

**The real-vs-test decision is deterministic:** a vault is a test vault only if
its resolved path is inside that root **and** it carries
`.obsidian/odh-test-vault.json`, written by `create`. The harness treats anything else as
real and refuses it, including a lookalike directory dropped under the root. There
is no `--force` for this check. Registry entries pointing outside the root are
never read for mutation and never deregistered.

`--reset content|config|all` re-baselines a persistent vault (notes out /
settings in / both, and `all` deregisters and deletes).

**Ownership is asserted before every delete, in every command that writes.**
The marker decides, not the path: `create` refuses an existing directory without
`.obsidian/odh-test-vault.json` (exit 2) and replaces it only under an explicit
`--force`, so a real vault under a `--vault-root` the user pointed at survives.
`--reuse` refuses the same case — adopting an unmarked directory writes a marker
that later authorises its deletion. `reset --config` removes `.obsidian`, which
holds the marker, so it writes a fresh one back; without that the vault it
leaves behind can never be destroyed by the tool. A build that no longer ships
`styles.css` removes the installed copy, or a reused vault tests the previous
build's CSS.

**A failed setup keeps what it did not create.** When the run dies between
`create` and its first check — a timed-out `open`, a rejected configuration read
before `create` even ran — the setup handler must not call `destroy --force`. In
persistent mode that is the developer's bench, seeded notes and settings
included; keep it, retry `open` once, print where it is and that
`--destroy-vault` removes it, then rethrow. For an ephemeral vault, attempt
`destroy` **without** `--force` and pass `--force` only when this run created the
vault: the marker still lets a half-created vault be cleaned up, while a
directory the run never created survives. Do not gate the attempt on a
`created` flag alone — `create` can die mid-way and leave a registered vault
that flag would never remove.

**Cleanup runs step by step, each under its own guard.** A `finally` block whose
first statement is a CLI call that can hang (`plugin:reload`) skips everything
after it: the debugger stays attached to the user's app and an ephemeral vault
stays registered. Wrap every step (`plugin:reload`, the `dev:*` clears,
`dev:debug off`, the vault destroy) in its own try/catch, report the failed step
with its label, and let the run's own exit code stand.

**Seed content so the vault looks like the Sandbox.** `e2e.seed` copies the
*notes and attachments* of another vault — read-only, never its `.obsidian`, so
plugins, themes, workspace and caches stay behind:

```jsonc
{ "e2e": {
  "vaultMode": "persistent",
  "seed": "sandbox",                                  // or a committed dir
  "resetVault": "content"                             // never | content | config | all
} }
```

`"sandbox"` reads the vault named Obsidian Sandbox (it is never written to); a
directory such as `tests/e2e/vault-seed/` is better for determinism. Seeding
happens only into an empty vault, so a persistent vault is never re-seeded behind
your back.

**A test vault is a bench, not scratch space.** A persistent vault survives
every run until someone removes it on purpose: `--destroy-vault` passes that
instruction to the runner, `odh-vault destroy` does it directly. When the vault
is missing at the start of a run — deleted outside a run, or never built — the
runner states the fact, prints the exact `create` command, and asks
`Build a new test vault now? [y/N]` when a terminal is attached. The default is
No: an empty line, a timeout or any other word leaves the bench unbuilt and the
run fails. `--create` answers yes for one run, `ODH_YES=1` for scripts; a
headless run with neither never builds. Name the refusal in the message — "not
rebuilt without your say-so" — so nobody mistakes it for a broken harness.

**Guide the setup before automating it.** Restricted mode is one toggle in
Obsidian's settings. When a terminal is attached, the run says where the toggle
is, offers to wait, and flips it itself only if nobody answers or the run has no
one to ask. Naming the setting costs one line; changing it silently leaves the
developer wondering why plugins now load.

```bash
node scripts/odh-vault.mjs create  --name odh-e2e-myplugin --plugin my-plugin --artifact build \
                                   --seed sandbox --reuse --reset content
node scripts/odh-vault.mjs open    --name odh-e2e-myplugin
node scripts/odh-vault.mjs reset   --name odh-e2e-myplugin --content
node scripts/odh-vault.mjs destroy --name odh-e2e-myplugin --restore-previous
```

Trade-offs, registry mechanics and platform notes: `references/pristine-vaults.md`.


## Hard rules

- **Read before writing.** Detect the build script, artifact dir and plugin id;
  never assume `build/main.js`.
- **Test vaults only.** Never write into a vault the harness did not create: no
  `existing` mode, no backup-and-restore of somebody's real vault. Managed vaults
  live under the harness root and carry `.obsidian/odh-test-vault.json`; anything
  else is refused, with no override.
- **Never edit a managed file by hand.** Add e2e assertions in
  `tests/e2e/checks/*.mjs`; add unit tests in `tests/unit/`. The create-once
  `tests/mocks/obsidian.ts` and `tests/unit/harness.test.ts` carry provenance
  headers but are meant to be extended; upgrades leave them alone.
- **No false greens.** A test file that registers no tests, a bundle that fails,
  or a suite that cannot start must exit non-zero. If you skip a check, say so.
- **Secrets stay out.** Fixtures use dummy tokens; never read or write real
  Obsidian SecretStorage values, and never print a token from a test vault's
  plugin `data.json`. A test vault may carry a real test token for opt-in live
  checks; a probe may assert it is present with a boolean `jq` check without
  showing the value, and only the plugin reads it.
- **Write like Strunk.** Every generated file is prose somebody reads: the
  `AGENTS.md` block, `CONTRIBUTING.md`, gate and runner messages, your PR
  comment. Load `elements-of-style:writing-clearly-and-concisely` before
  drafting or copyediting template text; it is not auto-injected. Active voice,
  positive form, no needless words, concrete nouns (`references/writing.md`,
  rules from `elements-of-style:writing-clearly-and-concisely`). A failure
  message states what broke and what to do; it never apologises and never says
  "something went wrong". The managed block carries the same rule into every
  repo, with the source named — `obra/the-elements-of-style`, skill
  `skills/writing-clearly-and-concisely`, Strunk 1918 — and a vendoring command
  for agents whose repo has no skill loader.
- **Announce the vault switch before `test:e2e`.** Obsidian is a single app
  instance, so a managed-vault run moves the user's window to a throwaway vault
  and back. Say so first; never start one while they are working in a vault.
- **Get the scripts reviewed before shipping them into a repo.** Templates are
  copied into every repo that runs `init`, so a defect ships permanently: hand
  the harness to a second, stronger model for a defect pass, then re-run the
  selftest before declaring it done.

## Working with subagents

A harness engagement is mostly mechanical, with a few decisions that matter.
Route by what the task needs — full table and brief template in
`references/subagent-routing.md`:

| Work | Route |
|---|---|
| lookups, reading many files, "where does X live" | `scout`, or inline |
| digesting a forensics dump, structuring CLI output | `scribe` |
| "these two rules contradict — which holds?" | `analyst` |
| editing templates, making a suite pass | `coding`, and it must run the suite |
| the PR comment, the user-facing summary | `editor` |

Start cheap and escalate **on failure, not on doubt**. Every brief carries paths,
the constraint, the definition of done and the return shape. A child's summary is
a claim until you verify it yourself, and never ask the route that produced a
claim to verify it.

**Every edit to the harness defaults to a strong route.** It is sensitive code:
`odh-vault.mjs` deletes directories, the templates ship into other people's
repositories, and a defect reaches consumers through `upgrade`. Send the
implementation to `coding` and the drafting of policy prose to `analyst`; do not
reach for `scout` or `scribe`, and do not start cheap and escalate on doubt —
escalate first. A strong route still needs a full brief: paths, the current
marker version, the failing test to reproduce, and the no-push constraint. Verify
the result yourself.

Template and policy work carries a second reason for the strong route: a sentence
written into `templates/AGENTS-testing.block.md` ships into every adopting repo
and is read by people who cannot see how it was produced.

## Keeping the skill current

Learnings live in past sessions, not in this file. Sweep them deliberately —
never on a timer:

```bash
node scripts/forensics.mjs            # new Obsidian work since the last sweep
node scripts/forensics.mjs --days 90  # wider window
```

It reads the Hermes message store and the Copilot session store **read-only**,
writes a Markdown digest of failure signals and the user's own constraints, and
advances a watermark. You then re-check each candidate and either write a rule,
change a template (bump its `v<n>` header, add a selftest case), or reject it with
a reason. Procedure and cadence: `references/forensics.md`.

Run it before touching a template, after any engagement where something went
wrong, and monthly otherwise. For one specific session, use the
`session-history-forensics` skill — this is the sweep, that is the microscope.

## Harvesting a review into issues

A review of a **consumer** PR is a defect list for this repository: the reviewer
read the vendored `.odh/` and the templates, not the plugin. Bring it home, one
issue per finding, before fixing anything.

```bash
gh api repos/<owner>/<repo>/pulls/<n>/comments --paginate \
  --jq '.[] | {path, line, user: .user.login, body: (.body|.[0:200])}'
gh api repos/<owner>/<repo>/pulls/<n>/reviews
gh api repos/<owner>/<repo>/issues/<n>/comments      # the summary bot posts here
```

- **Zero comments is an answer, not a prompt to guess.** All three empty means
  the review has not run, or it is still a **pending** review, which is visible
  only to its author and to none of the endpoints above. Say what you checked and
  ask which PR or repository it is; never write issues from what a review of
  that kind usually says. An unpublished guess is indistinguishable from a
  fabricated finding once it is in the tracker.
- `gh` prints `hint:` lines to stdout when a PR has nothing to show. Pass
  `--jq` and read JSON rather than trusting the visual output.
- The finding's own words are the issue body: file and line, severity, the
  quoted detail, and the comment's `html_url` as the backlink. Strip the bot's
  provenance marker, its icon tags and the "follow-up prompt" block; keep the
  reasoning.
- Label them so the backlog stays countable (`gh label create coderabbit`), and
  create them in the repository that owns the code — a finding about
  `templates/scripts/odh-vault.mjs` belongs here, not on the consumer's PR. Read
  each `gh issue create` exit status, and count the URLs you got back.
- `analyst` drafts the documentation findings; `coding` takes the ones with a
  reproducible test. Neither pushes, and neither result is a rule yet: a review
  finding becomes a rule only after a test fails for the stated reason and then
  passes.

## Pitfalls

- **A fix in a template is not a fix in a repo that has its own copy.** `upgrade`
  replaces only files carrying an `@odh:template` header, so a repo adopted
  before the template existed keeps its unmanaged `scripts/check-pr-tests.mjs`,
  its own e2e runner or its own `.github/workflows/pr-tests.yml` untouched: the
  upgrade prints success, the file is not even listed, and the defect lives on in
  that repo. After fixing a shipped script or workflow, run
  `grep -L '@odh:template' <repo>/scripts/*.mjs <repo>/.github/workflows/*.yml`
  over `tests/` as well in every consumer, and patch the identical defect in each
  copy it names. A silent skip is indistinguishable from a clean upgrade.
- **A path filter that reads git without `-z` never sees a non-ASCII file.**
  `git diff --name-only` quotes any path holding bytes outside ASCII, so
  `src/café.ts` arrives as `"src/caf\303\251.ts"` and a `startsWith("src/")`
  test is false: the PR gate prints "no product source changes" and exits 0 on
  a change it never examined. Pass `-z` and split on `\0` in every script that
  classifies changed files, and prove it with a fixture repo whose only change
  is a committed `src/café.ts`.
- **Carry repo-specific policy back into the templates.** When a consumer repo
  tightens the managed Testing block or adds a rule outside it that narrows the
  block, move the general wording into `templates/AGENTS-testing.block.md` (bump
  its `v<n>` marker), update `templates/CONTRIBUTING.md` and
  `templates/docs/README.md`, add selftest assertions, bump `HARNESS_VERSION` and
  the skill version, then upgrade the consumer with this skill's
  `harness.mjs upgrade --apply`. Delete the repo-side override paragraph once the
  block carries the rule; it goes stale as soon as the next upgrade replaces the
  block.
- **A shared checkout can switch branches under you.** Parallel Hermes sessions
  work in the same repository; check `git branch --show-current && git status
  --short` before editing. If HEAD moved or a merge is in progress, never edit
  the conflicted tree: create a worktree from the branch the task started on
  (`git worktree add ../<task>-wt -b <branch> <base>`), symlink `node_modules`
  from the original checkout so the unit runner still works, and report the
  worktree path and branch.
- **Vendoring the harness into a PR: build the branch in a clean worktree off the
  PR base.** When the developer's checkout carries uncommitted feature edits,
  `git worktree add ../<name> -b <branch> origin/<base>` keeps the harness
  commit to harness files alone. Copy directories with `rsync -a <src>/ <dest>/`,
  never `cp -R <dir> <existing-dir>`, which nests the tree and silently doubles
  every test bundle. Run `npm run test:unit` in the new worktree before
  committing: a test written on the feature branch can assume a source shape
  the base lacks, so adapt the helper to the base contract there.
- **A harness-only managed block is dead code.** `init` and `upgrade` refuse a
  repository without `manifest.json`, so this repository cannot install a block
  into itself and no engine would ever rewrite one. Its own policy belongs in a
  plain `AGENTS.md` at the root; a `templates/*.block.md` written for the harness
  alone sits unread and invites a later session to keep it in step with the
  plugin block for nobody. Check which mechanism the repository can actually
  receive before writing the file.
- **Green comes from registrations, not from text that looks like a test.**
  Matching `\btest|it\s*[.(]` against the bundle passes a file that merely
  mentions them, and a passing `node --test` on a file that registered nothing
  completes the false green. Count registrations instead: a custom `node --test`
  reporter writes the number of `test:enqueue` events of type `test` to a file,
  the runner reads it after the process exits, and fewer than 1 fails the run.
  The first enqueue for a file can be the file itself, so pass over the first
  event before counting, then prove the edge with a fixture whose only test sits
  inside a `describe`.
- **A RED run must fail for the defect, not for the fixture.** When a new case
  needs build artifacts, give it its own directory and pass `--artifact <dir>`
  explicitly: a shared `build/` that an earlier case cleaned makes the case fail
  on `missing build artifact`, so no failure ever demonstrates the defect and
  the green that follows proves nothing. Read the failure message and confirm it names
  the behaviour under test before writing any implementation.
- **A rejected push means another session owns that branch now.** Consumer repos
  are shared too: `git push` failing with "fetch first" is the norm on a branch
  someone else pushed to mid-task, and it can happen several times as the other
  session bumps the harness version. First inspect `git log HEAD..origin/<branch>
  --stat`. If the new commits do not touch your files, `git fetch && git rebase
  origin/<branch>` is enough. If they rewrite the same files you have
  uncommitted edits in (state file, AGENTS notes, records), do not fight the
  rebase: save your unique edits, `git reset --hard origin/<branch>`, reapply
  only what the remote lacks, then rerun the gates. Never force-push over the
  other session's work. Re-run `test:unit`, `tsc --noEmit`, lint before quoting
  any number, and `git fetch` again right before push: the head you tested may
  already be behind. A suite result from before the sync describes a tree that
  no longer exists.
- **A tag can ship a file that was truncated, and the release still looks
  healthy.** Before telling anyone to pin a version, read the artifact at the
  tag (`gh api repos/<owner>/<repo>/contents/<path>?ref=<tag> --jq .size`, or
  `git show <tag>:<path> | wc -l`): a 0-byte harness script installs nothing and
  fails only at the consumer. Delete or supersede such a release rather than
  leaving it pinnable.
- **One Obsidian, one run at a time.** The app is a single instance, so two e2e runs overlap in it and the second stalls: `obsidian eval did not answer within 60s (app busy?)`, or a check that reads a modal another run opened. An ad-hoc probe in a throwaway fixture counts as a run — finish it and clean up its vault before starting the repo's suite, or you will debug a phantom regression. When the timeout lands on a different check in each rerun and no other run is active, bring the app to the front (`open -a Obsidian`) and rerun before bisecting the change; a timeout that repeats on the same check is worth debugging.
- **An interactive branch needs a real pty to be tested.** `script -q /dev/null cmd`
  gives the child a pty but does not deliver piped stdin to its `read`: the run
  echoes the line, the read times out, and the code takes its no-answer path. A
  prompt that "passed" that way proved nothing. Start the run in a pty session and
  write the answer to it, or test the decision separately and say which you did.
- The CLI answers only while the app runs. `obsidian --help` printing "The CLI is unable to find Obsidian" makes the suite's preflight fail before any check executes: start the app (`open -a Obsidian`), wait until the CLI answers, then run `npm run test:e2e`.
- The Obsidian CLI **exits 0 even on failure** — inspect output, treat
  `^\s*Error:` as failure. The reverse holds too: a non-zero exit must not be
  swallowed. Read the `status` of every `spawnSync` into the app (`plugin:enable`,
  `plugin:reload`, the `--restore` reload) and fail on it: an unchecked reload
  plus `print(stdout || "reloaded")` turns empty output into a success line,
  the command exits 0, and the next test run inspects the previous bundle still
  held in memory. The message names the step, says the files were already copied
  and nothing was rolled back, and the exit code is non-zero.
- **A label-driven gate needs `labeled` and `unlabeled` in its trigger.** The
  waiver is a label, and GitHub's default `pull_request` activity types
  (`opened`, `synchronize`, `reopened`) fire on pushed commits only, so adding a
  waiver leaves the red run red and removing one leaves the waived green. Keep
  the three and list both label types; assert the list in the selftest so a
  template edit cannot drop them.
- A build script that watches never returns: `esbuild.context()` plus
  `context.watch()` blocks the runner forever. Prefer a one-shot script
  (`build:beta`, `build:main`), and detect by preference order rather than by
  which script looks newest.
- `spawnSync` timeout does **not** end a wedged child: it sends `SIGTERM`, which
  the Obsidian CLI ignores while the app is busy, so the call blocks forever.
  Pass `killSignal: "SIGKILL"` on every call into the app or the vault script.
- A new vault needs two app-level steps before any plugin runs: `obsidian
  restart` (the registry is read only at launch; without it the URI open raises
  a "Vault not found" modal that blocks every later call) and restricted mode
  off (a fresh vault ignores `community-plugins.json`).
- `dev:console` only captures after `dev:debug on`. The debugger does **not**
  pause the renderer: measured on Obsidian 1.13, an uncaught async throw while
  attached still leaves `eval` answering in milliseconds, and capture survives a
  plugin reload. Attach before the load you care about, read at the end, detach
  in `finally`. Probe anyway — an older build may lack the command — and mark
  the checks **skipped** only when capture is genuinely absent.
- **A skip is a claim with an expiry date.** "Capture unavailable", "the app
  freezes", "this build cannot do X" written into a runner becomes permanent
  lost coverage the moment nobody re-tests it. Before accepting a skip as
  designed, reproduce the reason with a two- or three-command probe (attach,
  trigger, prove the app still answers), and put the measurement and the build
  version in the note that carries the claim. Two checks carried a freeze belief
  for a whole engagement and both ran green once it was measured; see
  `references/e2e-cli-cookbook.md`.
- **A type check is a guard only when CI runs it.** A `satisfies` type catches a
  missing translation only if the PR workflow runs `typecheck` or a unit test
  asserts the same invariant; a build that strips types catches nothing. When a
  plugin has locale files, add unit tests for locale key parity and hard-coded UI
  text so the PR gate exercises both. Pattern:
  `references/architecture.md#text-and-translation-guards`.
- Console lines arrive as `14:25:39 [ERROR] …`; searching for `Error:` silently
  passes everything. Parse `[LEVEL]` and filter.
- `dev:console level=debug` returns the entire debug buffer and can stall the
  runner or overflow its output buffer. Keep `dev:debug on` capturing in the
  background, assert on `level=error` and `level=warn`, allowlist only the
  fixture's known errors, and fail on BRAT warnings without failing on another
  plugin's warnings.
- `ODH_TRACE=1` prints every CLI call and its duration. When a run stalls, that
  trace names the step — reach for it before re-running with more patience.
- `eval` prints `=> <value>`; a missing marker means the eval failed.
- Settings tabs, commands and APIs register asynchronously — poll, never
  fixed-sleep. `obsidian commands filter=<id>` answers with **nothing**
  immediately after `plugin:reload` and with the full list about a second later,
  so a check that lists commands once fails on a plugin that loaded fine; wrap it
  in `ctx.poll(...)` until the expected ids appear, and say in the failure
  message what was missing rather than that the plugin is broken.
- A plugin dir symlinked to `build/` must be resolved with `realpath` before
  copy/restore, and files written by read-then-write to keep hardlinks.
- esbuild drops unused TS imports, so a "test" file with no `node:test` import
  bundles to nothing and `node --test` calls that file a pass.
- **A missing-import bundle hides the other RED tests, and `--filter` does not
  narrow by name.** `scripts/run-unit-tests.mjs` resolves the `--filter` value
  as a path before comparing, so `--filter <name>` matches no relative file and
  reports "no test files found"; and a bundle that fails to resolve a
  not-yet-created module exits the run before later bundles report. To confirm
  the behavioural RED tests beside such a file, move it aside for one run, read
  the remaining failures, then restore it.
- **The unit runner needs a `require` shim for CommonJS dependencies.** esbuild
  emits an ESM bundle; when a test reaches a plugin dependency that is CommonJS
  (nunjucks, spacetime), Node throws `Dynamic require of "events" is not
  supported` and the bundle dies before any test runs. The shipped smoke test
  touches none of those, so the harness looks green until the first real test
  imports plugin code. Runner template v2 adds an esbuild `banner` declaring
  `require` through `createRequire(import.meta.url)`. Upgrade a v1 repo with
  this skill's `harness.mjs upgrade --apply`, then copy the skill's `templates/`
  over the repo's `.odh/templates/`: `upgrade` refreshes the installed scripts
  from the skill but leaves the vendored template tree alone unless `copy-self`
  happens to fire.
- **A block marker must outrank the one already installed, not merely the last
  template's.** `replace-block` compares numbers. Bump the shipped marker
  forward (v6 → v7); never to a value another commit already shipped. Two
  sessions bumping one counter land on the same number, the comparison reports
  "current", and the new body reaches no repo that already sits at it — the
  upgrade prints success while `AGENTS.md` keeps the old policy. Read the
  installed marker in the consumer (`grep -n 'odh:begin testing' AGENTS.md`)
  before choosing the next number, and after upgrading grep that file for a
  phrase from the new body.
- **A clone can be ahead of the skill, not only behind it.** Another session may
  have pushed straight to the repository: `git push` then fails with "fetch
  first" while the skill still lacks that work. `sync-repo.mjs --check` compares
  the skill with the **local clone**, not with `origin`, so a stale clone reports
  "in step" while the repository has moved by two releases — `git fetch` in the
  clone (and compare with `origin/main`) before trusting either answer. Resolve
  the divergence in the clone; copying
  the skill over the repo would delete the newer text. `git fetch && git rebase
  origin/main`, expect conflicts only on the version lines, keep both bodies,
  then copy the clone back into the skill (`rsync -a --exclude .git --exclude
  README.md --exclude LICENSE --exclude install.sh --exclude .github <clone>/
  <skill>/`) and confirm `sync-repo.mjs --check` says "in step". Commit what the
  merge changed.
- **After bumping an `@odh:template … v<n>` header, fix the selftest that pins
  it.** `scripts/selftest.mjs` asserts the new marker after an upgrade (the
  runner check greps for `… v<n>` and fails with "runner replaced with v<old>").
  Change both together, then run
  `node scripts/selftest.mjs --deps <repo>/node_modules` so the execution cases
  actually run before you call the template fixed.
- The engine only **adds** missing `package.json` scripts; a script that exists
  with a different command is left alone with a note. Changing a shipped
  command therefore never reaches installed repos — say so, and update the
  existing value by hand in each repo you care about.
- A repo can hold `npm run harness:audit` with no `.odh/` behind it (fresh
  clone, deleted directory). Every generated script must call
  `node scripts/odh.mjs …`, never `node .odh/harness.mjs …` directly, or the
  failure is a `MODULE_NOT_FOUND` stack instead of the install command.
- **Count before you state a number.** File totals, check counts and "nothing is
  committed" are claims: run `git status --porcelain -uall | wc -l` and
  `git log --oneline -3`. A number repeated from earlier in the session is
  usually stale — the working tree changes under you between turns. The same
  holds for a status line: "the unit suite has one known failure", repeated two
  turns later,  describes a suite you have not run since. Re-run it or drop it. Quote the
  suite total from the unit runner's own `N bundle(s) green (M passed)` line:
  `node:test` also prints a per-file `ℹ pass N`, and that number is one bundle,
  not the suite — read as the total it understates a 57-test repo as 16, and the
  figure then propagates into release notes.
- **Name the tree, not "the repo".** Three copies of this text exist: this skill
  directory (not a git checkout), the clone you publish from, and every consumer
  repo that vendored `.odh/`. "The repo differs" cannot be acted on;
  `johannrichard/obsidian-dev-harness` or a path can.
- **Grep a word, not a sentence.** Markdown wraps, so checking a phrase such as
  `not rebuilt without your say-so` returns no match on a file that contains it
  across a line break. Search one unbroken token before concluding that a sync,
  a copy or a publish failed.
- **A green suite on a developer machine proves less than it looks.** Anything
  that reads app state — the Obsidian registry, a vault root under `$HOME` —
  passes locally and fails on a clean runner. Keep cleanup and inspection
  independent of `obsidian.json`, and prove it by re-running the selftest with
  `HOME` pointed at an empty directory before trusting CI with it. When CI
  disagrees with your machine, believe CI.
- **A lint autofix can redden a green suite.** Raising
  `eslint-plugin-obsidianmd` and running `--fix` rewrites `document.createElement`
  into Obsidian's `createEl` global and `document.createTextNode` into
  `activeDocument.createTextNode`. Headless tests install a JSDOM `document` and
  nothing else, so the suite fails in bulk with `ReferenceError: createEl is not
  defined` and looks like a broken plugin. Assign `globalThis.activeDocument`,
  `createEl` and `createFragment` (optional callback) wherever a test builds a
  DOM, then rerun before believing the failure list. Where a plugin builds a
  fragment and its text nodes from different documents (`new DocumentFragment()`
  from the main window with `activeDocument.createTextNode`), the append throws
  inside a render and the app stops answering CLI calls: e2e fails on an
  unrelated check with `eval did not answer within 60s`, and the failing check
  moves between runs. Build the fragment and its nodes from one document
  (`const doc = activeDocument;` then `doc.createDocumentFragment()` and
  `doc.createTextNode`) and the stalls stop. Full migration order:
  `references/store-review.md`.
- **A vendored `.odh/` breaks `eslint .` in repos with a typed flat config.**
  obsidianmd rules demand type information and fail on the `.mjs` templates
  under `.odh/`; a `globalIgnores` entry such as `'*.mjs'` matches only the repo
  root, not `.odh/templates/scripts/*.mjs`. Add `'.odh/'` and `'scripts/'` to
  `globalIgnores` and rerun lint before declaring the install clean.
- **Import mock-only helpers from the mock path, not from `"obsidian"`.** A
  test that imports `__hasNotice` or `__registerRequestUrlHandler` from
  `"obsidian"` runs (the runner aliases the specifier) but fails `tsc --noEmit`
  with "has no exported member". The alias exists only inside esbuild: `tsc`
  resolves the real package, so declare the helpers instead of rewriting every
  import. A `tests/types/obsidian-mock.d.ts` that opens `declare module
  "obsidian" { … }` (with `import type { RequestUrlParam, RequestUrlResponse }
  from "obsidian"` above it, so the file is a module) types them for the tests
  and adds no code. Do this when the repo keeps the shipped `harness.test.ts`,
  which imports from `"obsidian"` by design; a file you own can instead import
  from `../mocks/obsidian`, and both resolve to one module, so the shared state
  still works. Either way, add a `typecheck` script (`tsc --noEmit`) — without
  one the repo never runs `tsc`, the editor redlines are the only signal, and
  the harness audit reports the missing script as a gap for a reason.
- **Extend the Obsidian mock when bundling names a missing export.** The
  template mock covers what its smoke test needs, not the plugin's whole API
  surface. Add real behaviour for the gap (`parseYaml` / `stringifyYaml` via the
  plugin's `yaml` dependency, `getFrontMatterInfo` for code that splits a file
  header, for a repo that imports them), then rerun the suite; do not stub a
  parser the code depends on. When the source branches on `instanceof TFile`,
  build fixtures with `new TFile()` from the mock and set `path`, `name`,
  `basename` and `extension`: a plain object cast to `TFile` fails the check and
  silently takes the "does not exist" branch, so the test probes the wrong path.
- **A timed-out write to `AGENTS.md` is a refusal, not a glitch.** Hermes treats
  `AGENTS.md` as a protected agent-instruction file: a hand edit needs explicit
  user approval, and silence must not be retried through another path. The
  `harness.mjs init` script can create it; once it exists, ask the user before
  adding repo-specific notes around the managed block, and put what you can in
  `CONTRIBUTING.md` and the state file meanwhile.
- **Removing a competing runner means removing all of it.** `init` leaves a
  `test` script that already exists (e.g. `"test": "jest"`) untouched, so a
  repo whose jest files were deleted still routes `npm test` into a missing
  config. With the user's agreement delete the config, the mocks the old
  `moduleNameMapper` pointed at, and the runner dev dependencies, then point
  `test` at `npm run test:unit`. Grep `src/` for imports from `tests/` first:
  a fixture (like a sample-data module) can be production code in disguise.
- **Verify a third-party repo path by fetching it, not from memory.** A path
  written into a template ships to every repo that runs `init`; clone the repo
  or fetch the raw file first, then paste what you saw.
- **Prove RED by running the shipped version, not by reasoning about it.** A case
  that only fails once the fix exists demonstrates nothing, and a case written
  after the implementation needs its RED produced some other way. When the old
  behaviour is in a release, unpack that tag into a throwaway directory
  (`git -C <clone> archive <tag> | tar -x -C <dir>`) and run the same command
  twice against it: the defect shows as two comments created, two
  `gh issue comment` calls in the log. Use the same method for any claim of the
  form "it used to do X".
- **Drive `gh`-backed commands through a fake `gh` on `PATH`.** `record`, the PR
  gate and the deploy step all shell out, so a fixture that prepends a small
  script named `gh` to `PATH` — answering `repo view`, printing canned JSON for
  `api`, appending its argv to a log — lets a selftest assert the call shape (a
  create versus `--method PATCH`, the comment id, the number of calls) with no
  network and no token. Assert on the log, not on the exit code. The same
  technique reaches the e2e runner's failure paths without a live app: put a
  fake `obsidian` first on `PATH` and in `OBSIDIAN_CLI`, let it succeed for
  `create`/`destroy` and fail or hang for `open` or `plugin:reload`, then assert
  on what survives — the seeded note still present, the ephemeral vault gone —
  never on a private helper.

More: `references/troubleshooting.md`.

## References

- `references/pristine-vaults.md` — why the Sandbox is dirty; the isolation rules
  (safe root, marker, no `existing` mode); registry/URI mechanics.
- `references/architecture.md` — what belongs in which layer, with the decision
  table and the cost of getting it wrong.
- `references/e2e-cli-cookbook.md` — CLI behaviours and assertion recipes.
- `references/troubleshooting.md` — observed failures and their fixes.
- `references/local-mode.md` — install the harness outside the repo, promote it
  later; `@plugin/*` imports; what local mode deliberately does not do.
- `references/consumer-repo-adoption.md` — the post-`init` checklist for a repo
  with its own history: state-file fields to correct, competing runners,
  esbuild, ESLint flat config, path aliases, mock typing, seed vault.
- `references/forensics.md` — how to harvest new learnings, and the cadence.
- `references/migrating-e2e.md` — move a hand-written sandbox suite onto the
  harness runner: which checks are portable, the `ctx` mapping, the vault order.
- `references/writing.md` — house style for generated files, messages and PR
  notes; the Strunk rules applied to this project.
- `references/release-and-ci.md` — cut a release, choose an install URL, run the
  selftest in Actions, and reproduce a clean CI machine locally.
- `references/store-review.md` — the community directory's two gates, what the
  Scorecard measures, what `review` checks, and the order to migrate a repo onto
  the current lint plugin without breaking its tests.
- `references/subagent-routing.md` — route, brief and verify delegated work.
- `references/skill-eval.md` — how this skill tests and upgrades itself.
- `references/provenance.md` — what is verified, what is inferred, where from.

## Verifying this skill

```bash
node <skill>/scripts/selftest.mjs                  # structure, upgrade, gate
node <skill>/scripts/selftest.mjs --deps <node_modules>   # also executes the runner
```

`--deps` points at any `node_modules` containing `esbuild`; without it the
selftest reports the execution cases as skipped, never as passed.
