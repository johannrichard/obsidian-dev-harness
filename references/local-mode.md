# Local mode: a harness that is not in your repo

Not every repository wants test scaffolding in the tree. A maintainer reviewing a
pull request should not have to argue about a `tests/` directory, a
`.github/workflows` file, or an `AGENTS.md` block the project never agreed to.
But the developer working on the plugin still deserves the harness.

Local mode installs the whole thing **outside the repository**, and `promote`
moves it in later if the project decides it wants it.

```bash
node <skill>/scripts/harness.mjs local          # from the plugin repo root
node <skill>/scripts/harness.mjs promote --workspace <path>
```

## What it creates

```
~/Library/Application Support/obsidian-dev-harness/workspaces/<plugin-id>/
  harness.json            mode, repoRoot, pluginId, harnessVersion
  README.md               the two commands, with absolute paths
  scripts/run-unit-tests.mjs   runner (accepts --root and --tests)
  scripts/odh-vault.mjs        disposable vaults
  scripts/check-pr-tests.mjs   used only after promote
  tests/mocks/obsidian.ts
  tests/unit/harness.test.ts   first green, independent of your code
  tests/e2e/run-obsidian-cli.mjs
  tests/e2e/checks/example.mjs
```

(The root is `%LOCALAPPDATA%\obsidian-dev-harness` on Windows and
`$XDG_STATE_HOME/obsidian-dev-harness` on Linux; `ODH_WORKSPACE_ROOT` overrides
it, which is how the selftest keeps its fixtures in a temp dir.)

In the repository: **nothing.** The selftest asserts this by listing the tree
recursively before and after and requiring the two listings to be identical.

## Running the tests

```bash
node <ws>/scripts/run-unit-tests.mjs --root <repo> --tests <ws>/tests
```

Tests live outside the repo, so they cannot import the plugin by relative path.
The runner adds a bundler alias: `@plugin/foo` → `<repo>/src/foo` (with `.ts`,
`.mts` and `index.ts` resolution). That one indirection is what makes an
out-of-tree test suite possible at all.

```ts
import { greet } from "@plugin/index";
```

Everything else is identical to repository mode: esbuild bundles each test file,
`obsidian` is aliased to the shared mock, each bundle is run separately so an
empty suite cannot hide, and the exit code means what it says.

The e2e runner works the same way; it reads `repoRoot` from the stored config and
still only ever touches vaults it created under the harness root.

## Promoting

```bash
node <skill>/scripts/harness.mjs promote --workspace <ws>
```

`promote` reads `repoRoot` from `harness.json`, refuses if that path no longer
looks like a plugin repo, then runs the normal `init --apply` against it. You get
`tests/`, `scripts/`, the `AGENTS.md` block, the PR gate and the state file —
the same result as running `init` from the start. The workspace is kept (marked
`"mode": "promoted"`) so you can compare, and so a half-finished promotion is
recoverable.

## When to choose which

| Situation | Mode |
|---|---|
| Maintaining the plugin, or about to send a PR that adds tests | repository |
| Trying ideas on a fork/clone you do not own | local |
| The project has rejected test scaffolding, or has its own approach | local |
| You want the PR gate and CI | repository (or local, then promote) |
| Several checkouts of the same plugin | local, one workspace per checkout (id is the plugin id, so rename the workspace dir if you need two) |

## Limits, stated plainly

- Local mode does not add `npm run test:unit`; you call the runner, or put an
  alias in your shell. That is the price of not editing `package.json`.
- The PR gate (`check-pr-tests.mjs`) is only meaningful in repository mode; in
  local mode it is copied for convenience, and does nothing until promoted.
- One workspace per plugin id. Two clones of the same plugin share it, and the
  second `local` overwrites `repoRoot` — use `--workspace`/`ODH_WORKSPACE_ROOT`
  if you need them side by side.
