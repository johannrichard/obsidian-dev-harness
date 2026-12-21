# Migrating a hand-written e2e suite to the harness runner

A plugin that already tests against a live Obsidian usually has a runner of its
own: a fixed vault name, an inline `check()` helper, a backup taken before the
plugin is installed. That suite works, and it carries the project's real
assertions. This is how to move it onto the harness runner without losing them.

Read the whole suite before moving anything. One property decides the
migration: **does an assertion depend on state that already exists in the
developer's vault?**

## Sort the checks first

| Assertion kind | Needs seeded state? | Where it runs |
|---|---|---|
| plugin loads, version matches `manifest.json` | no | any vault |
| expected command IDs registered | no | any vault |
| modal/validation/error text after a command | no | any vault |
| settings tab renders, a toggle persists through reload | no | any vault |
| "the list shows my 4 beta plugins" | **yes** | needs a seeded `data.json` |
| "the missing-secret warning appears" | **yes** | needs a seeded settings state |
| "an existing beta plugin updates from GitHub" | **yes** | needs state and the network |

The first column is portable: those checks pass in a pristine vault and prove
more there, because nothing else is installed. The second column is not broken —
it tests accumulated state, which a fresh vault cannot supply by definition.

Real numbers from a plugin with 20 checks: 15 portable, 5 needing a seed. Moving
the 15 is mechanical. Moving the 5 means writing the fixture that produces the
state, which is a design decision about what the plugin's data looks like.

## Move the portable checks

1. Create `tests/e2e/checks/<plugin>.mjs`:
   ```js
   export const checks = [
     {
       name: "expected <plugin>:* commands exist",
       async run(ctx) {
         const { stdout } = ctx.vaultCli("commands", `filter=${ctx.pluginId}`);
         ...
       },
     },
   ];
   ```
2. Rewrite the helpers as `ctx` calls. The mapping is one-to-one:

   | In the old runner | In a check module |
   |---|---|
   | `evalJs(code)` | `ctx.evalJs(code)` |
   | `evalJson(code)` | `ctx.evalJson(code)` |
   | `vaultCli(...)` | `ctx.vaultCli(...)` |
   | `fail(msg)` | `ctx.fail(msg)` |
   | `assertEqual(a, b, m)` | `ctx.assertEqual(a, b, m)` |
   | `sleep(ms)` | `ctx.sleep(ms)` |
   | `readFile(path.join(vaultPluginDir, f))` | `ctx.readPluginFile(f)` |
   | `path.join(buildDir, f)` | `path.join(ctx.repoRoot, ctx.config.build.artifactDir, f)` |
   | `PLUGIN_ID` | `ctx.pluginId` |
   | `NETWORK_OPT_IN` | `ctx.network` |

3. Run the suite once with the old runner still in place and the new modules
   unloaded. Expect the same count and the same names — a rewrite that changes
   results is a rewrite bug, not a finding.

## Handle the vault lifecycle last

The harness runner builds its own vault under the harness root. A suite written
against a fixed vault name will fail on `vault not found`, and that is the
correct signal: the checks must learn the vault that `ctx` gives them.

Order matters when state is needed:

1. `create` with `--reuse --seed <dir>` (or `seed: "sandbox"` in the config);
2. install the plugin as the only community plugin;
3. enable it, and confirm restricted mode is off first;
4. reload;
5. assert;
6. `persistent`: keep the vault. `ephemeral`: destroy it.

The default is `persistent`: the vault is the developer's test bench, so it
survives the run and accumulates state. Do not delete it on the way out, and do
not rebuild it if it went missing — the runner stops and asks for `--create`
instead.

Seeding copies notes, never `.obsidian`. A check that needs plugin settings must
write `data.json` into the vault itself, or the vault must be `persistent` with
`resetVault: "content"` so settings survive a reset.

## Definition of done

- The old runner is deleted from the repo, and the harness runner is the only
  entry point (`npm run test:e2e`).
- The check count and the check names match the old suite, minus the ones you
  deliberately dropped — with the reason written down.
- A live run is green, twice in a row, on the vault the config creates.
- `npm run harness:audit` reports `e2e runner lifecycle` as satisfied.

## The first live run will fail

A ported suite has never touched a real app. Expect setup failures before any
assertion runs, in this order — all of them are harness bugs, none are plugin
bugs, and each one is documented with its symptom in
`references/troubleshooting.md`:

1. the build script watches, so the run never reaches the vault;
2. the fresh vault is in restricted mode, so the plugin never loads;
3. registering the vault does not reach the running app, so the switch raises a
   blocking dialog;
4. a console assertion reads the CLI's own debug traffic (`Received CLI command
   {…}`, `No console messages captured.`) and fails on it;
5. a modal from an earlier check leaks into the next one.

Work through them one at a time and re-run. Each costs minutes to diagnose and
one line to fix, and the alternative — porting more checks before the runner is
proven — hides every new defect behind the first one.

## Checks are entries, not steps

A module's `checks` array runs top to bottom, and each entry must stand alone: it
may not rely on a modal, a settings tab, or a seeded row the previous entry left
behind. Ported suites usually do, because the old runner was one
script with an implicit sequence.

- Open the UI state the check needs, at the start of the check.
- Close it at the end, or start with a cleanup that tolerates leftovers.
- Seed data through the plugin's own settings API and `saveSettings()`, then
  reload: the vault starts empty, so a check that passes proves the plugin works
  from zero. A committed `data.json` fixture is not needed for this, and one that
  drifts from the plugin's schema is a trap.

## When a capability is missing, skip

Porting exposes checks that cannot run on every machine — a `dev:console` an
older build lacks, a DOM hook a newer build renamed, a network assertion without
`--network`. Report them through `ctx.skip(reason)`: the runner lists them as
skipped and keeps them out of the pass count. A check that quietly returns on an
empty buffer is a false green, and false greens are the only thing this harness
exists to prevent.

## What not to do

- Do not port checks by copying the runner wholesale into a module and calling it
  done: `ctx` is the contract, and a module that reaches for `process.argv` or a
  fixed path is the old runner wearing a new filename.
- Do not raise `allowConsoleErrors` to make a check pass. Fix the plugin or fix
  the check.
- Do not keep both runners "for safety". Two entry points mean nobody knows
  which one is green.
