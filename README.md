# obsidian-dev-harness

A test harness for Obsidian plugins, installed by one script. Unit tests run
headless in Node; UI and app-integration checks run against a live Obsidian
through the Obsidian CLI, in a test vault the harness creates and never yours.

No test framework, no dependency, no npm package.

[![selftest](https://github.com/johannrichard/obsidian-dev-harness/actions/workflows/selftest.yml/badge.svg?branch=main)](https://github.com/johannrichard/obsidian-dev-harness/actions/workflows/selftest.yml)

```bash
curl -fsSL https://raw.githubusercontent.com/johannrichard/obsidian-dev-harness/main/install.sh | bash -s -- init --apply
```

Pin a version by fetching the script from a tag — a tag never moves, `main` can:

```bash
ODH_REF=v1.6.1 curl -fsSL https://raw.githubusercontent.com/johannrichard/obsidian-dev-harness/v1.6.1/install.sh | bash -s -- init --apply
```

Target a checkout you are not standing in with `ODH_DIR=/path/to/repo`. There is
no npm package and nothing to `npm install`.

Run it at the root of a plugin repository. It writes:

| Path | What it is |
|---|---|
| `scripts/run-unit-tests.mjs` | headless runner: esbuild + `node --test` |
| `scripts/odh.mjs` | shim behind `npm run harness:*`; fetches the harness when `.odh/` is missing |
| `scripts/odh-vault.mjs` | creates, opens, resets and destroys test vaults |
| `scripts/check-pr-tests.mjs` | fails a PR that changes source without touching tests |
| `tests/mocks/obsidian.ts` | the `obsidian` module, enough of it to unit-test logic |
| `tests/e2e/run-obsidian-cli.mjs` | the live runner; drop `checks/*.mjs` beside it |
| `.odh/harness.mjs` | the harness itself, vendored and versioned |
| `AGENTS.md` | a managed block: commands, two-gate spec and TDD policy, vault rules, writing rules |
| `docs/README.md` | the work-record layout: specs, plans and verification |
| `.obsidian-dev-harness.json` | detected state: plugin id, build script, vault mode |

Then:

```bash
npm run test:unit      # seconds, CI-safe
npm run test:e2e       # needs Obsidian and its CLI; desktop only
npm run harness:audit  # what is missing or out of date?
```

## Why it exists

Obsidian's CLI can drive the app, so plugin behaviour is testable end to end —
activation, settings, commands, modals. Doing it by hand means a scratch vault, a
rebuild, a manual reload and a click-through, per run. The first version of this
harness found six defects in one plugin within one afternoon: a watch build that
never exits, a vault registry read only at launch, a fresh vault that starts in
restricted mode, a debugger attach that freezes the app, a CLI process that
ignores `SIGTERM`, and modal state leaking between checks.

## Test vaults

A vault the harness builds is a bench, not scratch space. It persists between
runs, accumulates content, and is destroyed only when you say so
(`--destroy-vault`, or `node scripts/odh-vault.mjs destroy`). If it is missing at
the start of a run, the harness stops and prints the command that rebuilds it.

The harness writes only into vaults it created, recognisable by
`.obsidian/odh-test-vault.json`. It has no restore path for your own vault,
because the app writes to a vault while it is open and "restore afterwards" is a
race that corrupts silently. Your vaults are read for nothing and touched never.

## Requirements

- Node 20+
- macOS for the e2e layer, with Obsidian installed and the `obsidian` CLI on
  `PATH`. The unit layer runs anywhere.
- A build script that exits (`build`, `build:beta`, not `build:dev` when that is a
  watch build). The harness kills a build at five minutes and says why.

## Limits, stated plainly

- Console capture needs `dev:debug on`, which pauses the app's JavaScript. Checks
  that need console output report themselves **skipped**, never passed.
- Obsidian is a single app instance: an e2e run moves your window to a test vault
  and back. Do not start one while you are working in a vault.
- Windows and Linux vault registry paths are untested.

## Working with an agent

`SKILL.md` is written for agents; point yours at it, or install the directory as a
skill. The `AGENTS.md` block this harness writes states the rules an agent must
follow: approve the spec and the key-test mapping, write the test first, verify
by running, leave the bench standing, write like Strunk.

## License

MIT.
