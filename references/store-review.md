# The community directory review

Every plugin listed at community.obsidian.md is scanned when it releases, and the
result is published as a Scorecard. A submission is also checked when it enters
the directory. Two gates, two different rule sets, and a plugin can be live and
green while a new submission of the same code would not be.

`harness review` covers the part a repository owns. It does not reproduce the
scanner; it makes the machine-checkable subset visible before a release, so a
warning is found at the desk instead of on the listing page.

## The two gates

**Submission.** [`validate-plugin-entry.yml`](https://github.com/obsidianmd/obsidian-releases/blob/HEAD/.github/workflows/validate-plugin-entry.yml)
in `obsidianmd/obsidian-releases` checks the manifest and description: the
`fundingUrl` is a funding link or there is none, the description is 250
characters or fewer and ends with a period, no emoji, correct capitalisation of
Obsidian, Markdown and PDF, command IDs carry no plugin ID, and the sample code
is gone. [`Submission requirements`](https://docs.obsidian.md/community-directory/submission-requirements-for-plugins)
and [`developer policies`](https://docs.obsidian.md/community-directory/developer-policies)
add the policy layer: a LICENSE, attribution for borrowed code, disclosure of
network use, vault-external access, telemetry and accounts.

**Review.** After each release, the directory lints the source with
`eslint-plugin-obsidianmd`'s `recommended` configuration — ESLint core,
typescript-eslint type-checked, the obsidianmd rules, plus `@microsoft/eslint-plugin-sdl`,
`no-unsanitized`, `depend` and `import` — and adds checks no local lint can do:
vulnerable dependencies, build verification against the repository source,
GitHub artifact attestation, unsafe API calls, and behaviour disclosures
(network, clipboard, vault read and write, `eval`).

The scanner's internals are not published. The account used here comes from a
third-party reference ([gapmiss/obsidian-plugin-skill, `community-scanner.md`](https://github.com/gapmiss/obsidian-plugin-skill/blob/main/.agents/skills/obsidian/reference/community-scanner.md),
verified against plugin 0.6.0) and from what the Scorecards print. Treat the
rule list as a good approximation, not as a spec.

## What the Scorecard shows

| Section | Meaning |
|---|---|
| Health | hygiene (README, LICENSE, description, CONTRIBUTING), maintenance (commits, release recency), responsiveness (issue close rate), adoption |
| Review | passed checks, risks, warnings from the automated scan |
| Disclosures | informational, not penalised: clipboard, base64, vault read/write, network, dynamic code, system identity |

The Scorecard describes the **last scanned release**, not the working tree. A
file added today does not move it until the next release.

## What `harness review` checks

| Check | Level | Fix |
|---|---|---|
| `eslint-plugin` | fail | `eslint-plugin-obsidianmd` declared at or above the floor (default 0.6.0) |
| `eslint-installed` | warn | the installed copy is below the floor |
| `eslint-config` | fail / warn | a flat config spreading `obsidianmd.configs.recommended` with `parserOptions.projectService` |
| `eslint-ignores-odh` | fail | `.odh/` in `globalIgnores`; without it `eslint .` dies on harness templates |
| `lint-script` | warn | some `lint*` script runs `eslint .` from the root, so `manifest.json` and `LICENSE` are linted |
| `manifest-description` | fail | ends with a period, 250 characters or fewer, no emoji |
| `manifest-name` | warn | not all capitals |
| `manifest-minapp` | fail | `minAppVersion` present and version-shaped |
| `attestation` | warn | a workflow attests the release assets, naming `main.js` |
| `build-output` | fail | `main.js` is not committed |
| `readme` / `license` | fail | present |
| `contributing` | warn | present |
| `deprecated-packages` | warn | no `builtin-modules`-style package |
| `eslint-run` (`--lint`) | fail / warn | the project's own eslint reports no errors |

```bash
node .odh/harness.mjs review          # static checks
node .odh/harness.mjs review --lint   # and run the project's eslint
node .odh/harness.mjs review --json   # machine-readable
```

Exit 1 means a blocking issue. Warnings do not fail the command, because the
directory treats most of them as advisory — but it shows them to users, so
clear them anyway.

## The floor

The cleanest way to fail review is an old linter. The same source that reports 8
problems under `eslint-plugin-obsidianmd` 0.3.0 reports 38 under 0.6.0, and the
scanner runs the newer one. Raise the floor in `.obsidian-dev-harness.json`:

```json
{ "review": { "eslintFloor": "0.6.0" } }
```

Keep `typescript-eslint` current too: `recommended` enables type-checked rules,
and the plugin expects at least 8.70.1 for a correct
`no-unnecessary-type-assertion`.

## Adopting the review in an existing repo

A repo that was accepted years ago carries a linter from years ago. Bring it up
in this order, and run `review --lint` after each step so the count moves for a
reason you can name.

1. **Raise the floor.** `npm i -D eslint-plugin-obsidianmd@^0.6.0
   typescript-eslint@^8.70.1`, then `npm install`. Expect far more findings than
   before — the same source goes from 8 problems to 38 — and treat every one as
   newly visible, not newly broken.
2. **Ignore the harness.** Add `.odh` to `globalIgnores` before running lint, or
   `eslint .` dies on `.odh/templates/scripts/*.mjs`, which the recommended
   config lints as `.mjs` source.
3. **Autofix, then read the diff.** `npx eslint . --fix` clears roughly half.
   Read what it changed before running tests; the conversions are not cosmetic
   (see the pitfalls below).
4. **Fix the rest by hand.** `--fix` cannot touch deprecated APIs, restricted
   disables or a config that cannot load type information.
5. **Verify three ways.** `npx tsc --noEmit`, `npm run test:unit`, then
   `harness review --lint`. A green lint with a red suite is a regression the
   autofix introduced.

### Pitfalls measured while migrating a real repo

- **`--fix` rewrites DOM calls into Obsidian's globals.** `document.createElement("a")`
  becomes `createEl("a")`, and `document.createTextNode(…)` becomes
  `activeDocument.createTextNode(…)`. Headless unit tests that install a JSDOM
  document but not Obsidian's globals then fail in bulk with
  `ReferenceError: createEl is not defined` — a symptom that looks like the fix
  broke the plugin when it only assumed the app's globals. In each test file
  that builds a DOM, also assign `globalThis.activeDocument`,
  `globalThis.createEl` and `globalThis.createFragment`. Give `createFragment`
  an **optional** callback: plugin code calls it bare and appends afterwards.
  Rerun the suite before reading anything else into the failure list.
- **`files`-scoped parser options do not cover the config file.** A config that
  scopes `parserOptions` to `files: ['src/**/*.ts']` and spreads
  `obsidianmd.configs.recommended` afterwards leaves every other file — including
  `eslint.config.mts` — untyped, and 0.6.0 aborts with *"requires type
  information"* while linting the config itself. Put the `projectService` block
  where it covers everything, and add the config file to
  `allowDefaultProject`.
- **Ignoring `.odh` can un-ignore the repo's own Node scripts.** A config that
  excluded `'*.js'` and `'*.mjs'` was hiding `rollup.config.mjs` and
  `deploy-local.mjs` by accident; replacing those wildcards with `'.odh'` and
  `'scripts'` makes `eslint .` abort with *"was not found by the project
  service"* for each one, and the message names the fix only vaguely. List the
  root scripts explicitly (`'rollup.config.mjs'`, `'deploy-local.mjs'`, the
  esbuild config) rather than by extension, so generated or vendored `.mjs`
  under `.odh/` stays ignored.
- **Restricted disables are errors, not preferences.**
  `eslint-comments/no-restricted-disable` forbids suppressing
  `obsidianmd/prefer-active-doc`, `obsidianmd/ui/sentence-case` and
  `@typescript-eslint/no-deprecated`, and `eslint-comments/require-description`
  reports any bare directive as undescribed, so the two rules together make an
  inherited disable block fail twice. Remove the directive and fix what it hid:
  sentence case is literal (`'Built-in filters documentation'`,
  `'Documentation in the wiki'`, `'Template preview (error):'`). A product name
  the rule would restyle belongs in the rule's `brands` list, not in a disable —
  a hostname counts (`brands: ["Readwise", "Obsidian", "readwise.io"]`), which
  is how a displayed URL keeps its own spelling. Where a deprecated field must
  still be read (a migration), cast once to a local legacy type
  (`const legacy = settings as unknown as { token?: string }`) and comment that
  this is the only code allowed to touch it, instead of a block of disable
  comments.
- **Chained lint scripts are fine.** `lint` → `lint:biome && lint:eslint`
  satisfies the root-`eslint .` rule as long as one `lint*` script runs it; a
  check that only reads `scripts.lint` reports a false gap.
- **Some warnings are the product decision.** An all-capital plugin name and a
  settings `display()` kept alongside `getSettingDefinitions()` are recorded as
  warnings and left alone: renaming a plugin or refactoring a settings tab is not
  a lint fix. Say which warnings you deliberately kept.

## Checks the harness cannot make

Two Scorecard outcomes come from the directory's own infrastructure, and a repo
can only prepare for them: **build verification** compares the published
`main.js` with the repository source, so a release built from a modified
working tree will fail it, and **malware/network scans** are reported as
unavailable in some releases. Both fix themselves by releasing from a clean CI
build.
