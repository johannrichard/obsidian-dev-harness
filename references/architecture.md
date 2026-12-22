# Architecture: what belongs in which layer

Two layers, one rule: **test in the cheapest layer that can actually observe the
behaviour.** Getting this wrong produces either a slow flaky suite (UI tests for
pure functions) or a confident green suite that never touches the thing that
broke (unit tests for code that only works when Obsidian is running).

| Behaviour | Layer | Why |
|---|---|---|
| Parsing, URL/repo validation, sorting, filtering | unit | pure functions, microseconds |
| Settings merge, defaults, migrations, version comparison | unit | no DOM, no app |
| Release selection, semver, GitHub response handling | unit | stub `requestUrl`, assert mapping and errors |
| Rate-limit and error mapping (`403`, `404`, `GHRateLimitError`) | unit | branches are hard to provoke live |
| Command registration, `window.<api>` exposure | e2e | needs a loaded plugin |
| Settings tab / modal DOM, button state, validation text | e2e | real Obsidian renders it, lazily |
| Toggle clicks persisting to `data.json` and surviving reload | e2e | crosses three subsystems at once |
| Protocol handler (`obsidian://…`) pre-filling a modal | e2e | app-level entry point |
| Cross-reload state, onunload cleanup | e2e | lifecycle is the app's |
| Locale key parity across translation files | unit | reads the locale modules; catches a missing key even when CI skips typecheck |
| Hard-coded UI text in DOM or settings code | unit | scans source; catches text that never reached the translation table |

## Layer 1 — unit (headless)

`scripts/run-unit-tests.mjs` bundles each `tests/unit/**/*.test.ts` with esbuild
(`platform: node`, `format: esm`) and runs the bundles on `node --test`.

- The bare `obsidian` specifier is aliased to `tests/mocks/obsidian.ts`, so the
  test and the code under test share **one** module instance. This is not
  cosmetic: the `requestUrl` handler registry and the `Notice` capture only work
  if both sides hold the same object.
- The mock implements real behaviour only for what logic depends on and leaves
  the rest as bare classes. A mock that implements everything is a second,
  wrong, Obsidian.
- No framework, no dependency: esbuild is already in the repo, `node:test` ships
  with Node. A plugin repo should not gain 40 MB of vitest to test semver
  comparison.
- Test files import plugin code with the repo's own tsconfig path aliases
  (`utils/…`, `services/…`, `src/…`); esbuild reads `paths` from the nearest
  `tsconfig.json`, so aliases work without configuring the runner. Keep the
  aliases in tests rather than long `../../src` chains.
- The bundle is ESM, so bundled CommonJS dependencies (nunjucks, spacetime)
  need a real `require`. Runner template v2 injects one through `createRequire`
  in an esbuild `banner`; without it Node throws `Dynamic require of "events" is
  not supported` the moment a test reaches that dependency.

Known sharp edge: esbuild drops **unused** TypeScript imports. A test file whose
only import is unused bundles to nothing, and `node --test` reports that file as
a pass. The runner therefore refuses a bundle with no `node:test` import. This
false green is real and was found while testing this harness, not theorised.

## Layer 2 — e2e (live app)

`tests/e2e/run-obsidian-cli.mjs` builds, installs into a vault, reloads the
plugin and drives Obsidian through the CLI:

- `eval` — run JS in the app, get `=> <value>` back.
- `dev:dom` — query the real DOM. `dev:css` — computed styles.
- `dev:console` / `dev:errors` — captured output, after `dev:debug on`.
- `plugin:reload`, `commands`, `plugins:enabled`, `dev:screenshot`.

Assertions live in `tests/e2e/checks/*.mjs` so harness upgrades never clobber
them; the runner imports every module there and runs `checks: [{ name, run }]`.

Why a disposable vault: see `pristine-vaults.md`. Short version — the built-in
Sandbox is a normal vault that accumulates plugins and never really resets.

## Text and translation guards

A plugin that translates its UI needs two unit tests, because a type check is
not a CI gate by itself:

1. **Locale key parity.** Flatten every locale module and compare its keys to
   the English module. Assert that no key is missing or extra, that every value
   has the English value's type, and that no string is empty. A
   `satisfies LocaleStrings` annotation catches the same missing key during
   `tsc --noEmit`, but the PR workflow runs typecheck only if its steps say so;
   the unit suite runs on every PR.
2. **Hard-coded UI text.** Scan `src/**/*.ts` for string literals in the
   properties that render UI text: `text:`, `setText`, `setName`, `setDesc`,
   `setPlaceholder`, `setButtonText`, `setTooltip`, and `setTitle`. Ignore
   template literals whose static parts contain no letters (they compose
   translated fragments), and allowlist proper names and code tokens such as
   author names or `manifest.json`. Keep the allowlist short; a UI label belongs
   in the locale files, not in the allowlist.

Both tests fail with the offending key or `file:line` literal, so the fix is
mechanical. Scope the scanner to the rendering APIs the plugin uses rather than
every string in `src/`: error logs, command ids, and storage keys are not UI
copy.

## The CI gate

`scripts/check-pr-tests.mjs` fails a PR that touches `src/` without touching
`tests/`. It is deliberately blunt: it cannot tell a good test from a bad one,
but it makes "no test at all" loud. Without it, an agent-written change with no
test passes review because the diff *looks* finished. Waivable by a maintainer
label (`skip-test-check`) for pure refactors, docs and config.

The gate is a floor, not a ceiling: a bad test plus the gate is still a bad
change. That is why the policy puts human approval on the spec and the key-test
mapping before code, and on the failing test before implementation, not on the
final diff alone.

## Cost model

- Unit suite: seconds, runs on every save and in CI.
- e2e: 20–60 s, needs desktop Obsidian, runs locally before a PR and never in
  CI (an app cannot be started in a GitHub runner reliably, and a flaky app test
  in CI teaches people to ignore red).
- Writing the failing test first: minutes. Debugging a subtle regression that
  shipped because nothing tested it: hours.
