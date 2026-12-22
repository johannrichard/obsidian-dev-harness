# Adopting the harness in an existing plugin repo

`harness.mjs init --apply` writes the files. What follows is the work that makes
the install true in a repo with its own history: an old test runner, its own
build, its own lint config, path aliases, a sandbox vault. Do it before you call
the harness installed.

## 1. Correct `.obsidian-dev-harness.json`

`init` writes state from detection. Three fields usually need a human look:

| Field | What `init` writes | What to set |
|---|---|---|
| `unit.runnerKind` | First of `vitest`, `jest`, `mocha`, `ava` found in the manifest, else `node:test` | `"node:test"` — the runner is always esbuild + `node:test`, regardless of what else is installed |
| `ci.baseBranch` | `"main"` | The branch PRs target (`beta`, `develop`, …) |
| `e2e.seed` | `null` | `"sandbox"` when the developer keeps an `Obsidian Sandbox` dev vault; the seed copies its notes read-only into the managed vault, never settings or plugins |

Also confirm `build.artifactDir`: a plugin whose rollup output sits at the repo
root gets `"."`; a `build/` layout gets `"build"`. Leave `e2e.vaultMode`
`persistent` for a plugin whose behaviour needs growing content.

## 2. Check for esbuild

The unit runner resolves `esbuild` from the project root and exits 2 when it is
absent. rollup- and tsc-only plugins have none: `npm i -D esbuild`. npm then
re-serializes `package.json` at two-space indentation; if the repo uses four
spaces, rewrite the file at its original indentation so the diff is only the
dependency line. Run `npm run test:unit` immediately: the smoke test proves the
alias, the bundler and the mock before any plugin test exists.

## 3. Retire a dead competing runner completely

Removing spec files leaves the machinery: `jest.config.js`, `babel.config.js`,
the mocks its `moduleNameMapper` pointed at, `"test": "jest"`, the runner
packages, an editor `jest.configPath` setting, a `coverage` comment. `init`
leaves an existing `test` script alone (it only adds `test:unit`, `test:e2e`,
and `harness:*`), so `npm test` keeps calling a runner whose config is gone.
With the user's agreement:

1. Grep `src/` for imports from `tests/` or `src/test/` before deleting fixtures.
   A production module may import a fixture (a sample-data module in a path
   alias) and the build breaks without it.
2. `npm uninstall` the runner and its presets/type packages.
3. Delete the configs, the mock folder, and the editor setting; leave `.gitignore`
   `coverage` but fix the stale comment.
4. Set `"test": "npm run test:unit"`.

## 4. ESLint flat config

A typed config (obsidianmd rules with `projectService`) fails on the vendored
`.mjs` templates: `.odh/templates/scripts/*.mjs` is not matched by a root-only
`'*.mjs'` ignore pattern and the rules demand parser services. Add `'.odh/'`
and `'scripts/'` to `globalIgnores`, then run `npm run lint`; a clean lint is
part of 