# Pristine vaults for e2e runs

## The problem

E2E needs a vault where the plugin under test is the only variable. Obsidian's
built-in **Sandbox vault** is widely assumed to provide that, and it does not.

Verified on this machine (macOS, Obsidian with the CLI enabled):

- `~/Library/Application Support/obsidian/Obsidian Sandbox` is a **normal
  vault** in `obsidian.json` like any other.
- It held **593 MB** and **15 community plugins** (`vare`, `hot-reload`,
  `copilot`, `readwise-mirror`, `obsidian42-brat`, `alias-linker`, …), plus
  Copilot index chunks and a workspace file. Every one of those is noise in an
  e2e run: extra commands, extra DOM, extra console output, extra startup cost.
- Forum reports match: the reset only happens when the vault is opened from
  **Help → Open Sandbox Vault**, not from the vault switcher; even then it
  restores the default notes but does not delete files or plugins you added.
  <https://forum.obsidian.md/t/restore-sandbox-vault-ii/75886> (posts 2, 4, 5)
  — one user reports the cleaning feature broke permanently after heavy use.

Conclusion: never build a test contract on the Sandbox vault. Decide the vault
yourself, every run.

## Options, in order of preference

### 1. Ephemeral vault per run (default for logic)

A throwaway vault created from scratch under the harness root, opened for the
run, deleted afterwards.

- `.obsidian/community-plugins.json` contains exactly `["<plugin-id>"]`.
- `.obsidian/plugins/<plugin-id>/` holds the built `main.js`, `manifest.json`,
  and `styles.css` if present. Nothing else.
- `.obsidian/core-plugins.json` enables only what tests need (file explorer,
  switcher, command palette), `themes/` and `snippets/` are absent.
- `.obsidian/odh-test-vault.json` marks it as disposable.
- One `welcome.md` (or a seed, below), so "active file" logic has something to
  point at.
- Registered in Obsidian's vault registry only for the run, then deregistered.

Cost: an app vault switch at the start and end of the run (seconds). Benefit: the
run starts from Obsidian's own defaults every time, and a crashed run cannot
leave residue in a vault anyone cares about.

### 2. Persistent ("evolving") vault (for plugins that need accumulating data)

Same construction, but `--reuse` keeps the vault between runs. This is the right
mode when the plugin under test is about content that grows: a readwise mirror,
an indexer, a sync plugin, a plugin that maintains history. A pristine vault
cannot prove those behaviours — the second run is the interesting one.

```bash
node scripts/odh-vault.mjs create --name odh-e2e-mirror --plugin my-plugin \
  --artifact build --reuse --seed tests/e2e/vault-seed --reset content
```

- The vault persists under the harness root (see the root table above): outside
  the repo, disposable by definition, and never in a synced folder — Obsidian
  Sync or iCloud would turn a wiped vault into sync conflicts.
- `--reset content` wipes notes but keeps `.obsidian` (settings, plugin data);
  `--reset config` keeps notes and rebuilds settings; `--reset all` deregisters
  and deletes. Choose per suite: a mirror test usually wants `content` reset with
  config kept, so credentials/settings survive; an indexer may want neither.
- Reuse never re-seeds (re-seeding would resurrect files you deleted) and never
  removes a plugin someone added by hand — it appends the plugin under test if
  missing and prints the resulting list, so drift is visible rather than silent.
- Inspect it any time with `node scripts/odh-vault.mjs status --name <vault>`.

### 3. Fresh vault from a template, per branch/worker

Same as (1) but materialised from a template directory under version control,
so parallel e2e jobs each get their own vault and cannot collide. Worth it only
if you actually run e2e concurrently; otherwise (1) is simpler.

### 3. A "use my existing vault with backup/restore" mode — deliberately not offered

Many plugins do this: copy `.obsidian/plugins/<id>` aside, write the new build,
run, restore in `finally`. It is refused here, and this is the one design
decision worth explaining rather than debating.

- Obsidian is writing to that vault while the run happens: `workspace.json`,
  `data.json`, indexes, caches, sync state. "Restore" is a best-effort race, not
  a guarantee, and the failure mode is silent corruption of a vault someone
  cares about.
- A test that passes in a vault full of other plugins proves less than it claims:
  the other plugin's DOM, commands and console output are all in scope.
- The restriction also makes the harness auditable: there is exactly one place it
  reads (a seed) and one place it writes (its own root).

If a plugin genuinely cannot be tested in a fresh vault, the answer is a
persistent harness vault that is seeded to look like the real thing — not a
write into the real thing.

### Isolation rules (the code, not just the docs)

- Vaults live under `SAFE_BASE/vaults` — macOS
  `~/Library/Application Support/obsidian-dev-harness/vaults`, Windows
  `%LOCALAPPDATA%\obsidian-dev-harness\vaults`, Linux
  `$XDG_STATE_HOME/obsidian-dev-harness/vaults`. `ODH_VAULT_ROOT` or
  `--vault-root` overrides it (the selftest points it at a temp dir).
- `create` writes `.obsidian/odh-test-vault.json`. `open`, `reset` and `destroy`
  call `assertManagedVault()`: resolved path must be inside the root **and** the
  marker must exist. No `--force` bypasses it.
- Registry lookups match the exact resolved path inside the root. A basename
  collision elsewhere is refused rather than guessed at, and entries outside the
  root are never deregistered.
- Registry writes go through a unique timestamped backup under
  `SAFE_BASE/registry-backups/` and an atomic temp-file rename.

## Making a fresh vault look like the Sandbox

Obsidian's Sandbox ships sample notes, which is exactly the content you want for
realistic tests — canvas files, links, attachments, a few notes with frontmatter.
That content is copyable; its configuration is not.

`--seed <dir|sandbox>` copies a vault's **content only**: everything except
`.obsidian/`, `.trash/`, `.git/` and `node_modules/`, skipping files over 25 MB
(indexes, video attachments). Plugins, themes, snippets, workspace state and
caches stay behind, which is the whole point.

- `--seed sandbox` resolves the vault named "Obsidian Sandbox" from the registry
  and copies its notes. Convenient, and it *is* the content Obsidian ships — but
  anything a human added to that vault comes along too, so treat it as a
  starting point, not a fixture.
- `--seed tests/e2e/vault-seed` (a directory in the repo) is the better default
  for anything repeatable: reviewable in a PR, identical on every machine and in
  CI-like runs, and small.
- Seeding happens only into an **empty** vault. A persistent vault is never
  re-seeded on reuse (that would resurrect notes someone deleted deliberately);
  use `--reset content` first if you do want the seed back.

So: yes, a per-run vault can look like the Sandbox — same starting notes, none
of its baggage. What it cannot be is a *copy* of a Sandbox someone has been
working in for months, because those two goals (realism and repeatability)
contradict each other; pick the seed you want and freeze it.

## Mechanics that make this work

**The vault registry.** Obsidian stores known vaults in `obsidian.json`:

- macOS `~/Library/Application Support/obsidian/obsidian.json`
- Linux `$XDG_CONFIG_HOME/obsidian/obsidian.json` (usually `~/.config/…`)
- Windows `%APPDATA%\obsidian\obsidian.json`

Shape (verified on this machine):

```json
{"vaults":{"468e72df46e6f784":{"path":"/…/Obsidian Sandbox","ts":1783955742946,"open":true}, …},
 "openSchemes":{"zotero":true},"insider":true,"cli":true,"language":"en-GB"}
```

`id` is a 16-hex string; `ts` is a milliseconds timestamp that Obsidian updates
when a vault is opened; `open: true` appears on more than one entry and is
therefore **not** a reliable "active vault" marker. The harness treats the
newest `ts` — excluding the managed vault itself — as the one to return to.

Three rules the tool follows, each learned from a way this goes wrong:

- **Match the exact resolved path**, never the basename. Two vaults can be named
  "Obsidian Sandbox"; deregistering the wrong one costs the user their vault
  list. A basename collision at a different path is refused, not guessed at.
- **Write atomically** (temp file + rename) and keep a **unique timestamped
  backup** per operation. One shared `.bak` is gone after the second write
  (create then destroy), which is exactly when you need it.
- **Switch before you delete.** Removing the directory Obsidian is displaying
  leaves it pointing at nothing; the tool opens the previous vault, verifies via
  the CLI that it is active, and only then deregisters and deletes. If no safe
  switch exists it refuses unless `--force`. Community tooling confirms this is the sanctioned (if unofficial)
way to register vaults: <https://github.com/Physics-of-Data/obsidian-open-vault>,
<https://github.com/Bip901/obsidian-cli> (`obsidian open <path>`, `obsidian new
<path>` from a template), <https://forum.obsidian.md/t/how-to-register-a-new-vault-programatically/107955>.

**Opening it.** `obsidian://open?path=<url-encoded absolute path>` switches a
running Obsidian to that vault without a restart; `open` on macOS, `xdg-open` on
Linux, `start` on Windows. After the call, poll the CLI
(`obsidian vault=<name> vault info=path`) until the path matches — do not sleep
a fixed amount and hope.

**The official CLI only addresses known vaults by name.** Its help documents
`vault=<name>` as the first argument, and it lists vaults with `obsidian vaults
verbose`. So registration has to happen before the CLI can be pointed at a new
vault. (A future CLI may grow a `vault <path> --register` form — a forum feature
request describes exactly that: <https://forum.obsidian.md/t/open-folder-as-an-obsidian-vault-from-terminal-command-line-cli/111805> —
but do not depend on it.)

**One instance, one vault.** Obsidian runs a single app instance; switching
vaults for a test moves the user's window. Say so before a run, and put them
back afterwards (`--restore-previous`). If the app is not running, the URI
launches it; the CLI is only available once a window is up.

**CLI availability.** The CLI is opt-in (Settings → General → CLI, or the
`cli: true` flag seen in `obsidian.json`). A run on a machine without it must
fail with a clear message, not hang: `preflight()` checks `obsidian --help`
first.

## What the e2e runner does with it

```jsonc
// .obsidian-dev-harness.json
{
  "e2e": {
    "vaultMode": "ephemeral",        // or "existing"
    "ephemeralName": "odh-e2e-myplugin",  // optional, derived from the plugin id
    "vault": "Obsidian Sandbox",     // used only when vaultMode is "existing"
    "allowConsoleErrors": []         // regexes for known-benign console errors
  }
}
```

`ephemeral` skips backup/restore entirely (there is nothing worth restoring),
builds once, creates and opens the vault, runs the checks, and on the way out
reloads, deregisters, deletes the directory and reopens the previous vault.

## Caveats worth telling the user

- A vault switch interrupts whatever they were doing in Obsidian. Run e2e when
  that is acceptable, or use `existing` mode on a dedicated vault.
- Sync/iCloud-backed folders will fight a vault that is created and deleted on
  every run. Keep `.odh/vaults/` inside the repo and gitignored — which the
  harness does.
- Mobile vaults cannot be scripted this way; mobile e2e stays manual.
- Deleting a vault directory while Obsidian has it open leaves the app pointing
  at nothing until the next switch — deregister and delete *after* the app has
  moved (the harness opens the previous vault first, then removes the
  directory).
