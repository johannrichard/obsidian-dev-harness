# e2e CLI cookbook

Everything here was observed on a live Obsidian with the CLI enabled
(`/usr/local/bin/obsidian`). Re-verify after an Obsidian upgrade: `obsidian
--help` is authoritative and changes.

## Command shapes

`vault=<name>` must be the **first** argument, otherwise the scope is ignored
and you silently drive whichever vault is active.

```bash
obsidian vault="Obsidian Sandbox" eval code="app.appVersion"
obsidian vault="Obsidian Sandbox" dev:dom selector=".modal" total
obsidian vault="Obsidian Sandbox" dev:console level=error
obsidian vault="Obsidian Sandbox" dev:console clear
obsidian vault="Obsidian Sandbox" dev:errors clear
obsidian vault="Obsidian Sandbox" plugin:reload id=my-plugin
obsidian vault="Obsidian Sandbox" plugins:enabled filter=community versions
obsidian vault="Obsidian Sandbox" commands filter=my-plugin
obsidian vault="Obsidian Sandbox" vault info=path
obsidian vaults verbose          # name<TAB>path for every known vault
```

`dev:console` accepts `clear`, `limit=<n>` and `level=log|warn|error|info|debug`
and captures nothing until `dev:debug on` runs; before that it prints
`Error: Debugger not attached.` and still exits 0. The debugger does not pause
the app: an uncaught async throw while attached still leaves `eval` answering in
milliseconds, and capture survives a plugin reload, so attach once before the
load you care about and read the buffer afterwards. Keep a probe for builds that
lack the command, and mark the console checks skipped only there.

```js
function enableConsoleCapture() {
  vaultCli("dev:debug", "on");
  const probe = vaultCli("dev:console", "limit=1").stdout;
  const ok = !/Debugger not attached|not found|Unknown command/i.test(probe);
  return { ok, entries: (level) => ok ? parseConsole(vaultCli("dev:console", `level=${level}`, "limit=200").stdout) : [] };
}
```

`dev:errors` is the other channel, and it needs **no** debugger: uncaught
exceptions and unhandled rejections land there with a stack, so "the plugin
loads without errors" holds even when `dev:console` is missing. It does not
record `console.error` calls — those reach `dev:console` only — so neither
channel replaces the other.

The buffer carries the CLI's own traffic (`Received CLI command {…}`) and an
empty read answers `No console messages captured.` Filter both in the parser,
not in each assertion: as unclassified lines they fail a check that should have
passed, which reads as a plugin defect.

## Probe a capability claim before designing around it

A note saying "the debugger freezes the app" is a hypothesis with a shelf life,
and building around it silently deletes coverage. Settle it with three commands
and a stopwatch:

```bash
obsidian dev:debug on                                  # the suspected culprit
time obsidian eval code="'alive'"                        # does the app still answer?
obsidian eval code="setTimeout(function(){ throw new Error('probe') }, 100)" \
  && sleep 1 && obsidian dev:errors && time obsidian eval code="'alive'"
```

If `eval` answers in milliseconds after the throw, the debugger observes without
pausing and the capability is usable. Record the build version and the measured
numbers in the note that carries the claim, so the next agent inherits evidence
instead of a belief.

## Vault lifecycle commands

The CLI cannot create a vault and has no `vault:open`. What it does have:

```bash
obsidian vaults                 # names the running app knows
obsidian vaults verbose         # name<TAB>path
obsidian restart                # relaunch; re-reads obsidian.json
obsidian vault=X plugins:restrict        # "on" / "off"
obsidian vault=X plugins:restrict off    # leave restricted mode
```

Two consequences worth knowing before designing a switch:

- **The app learns vaults only at launch.** Registering one in `obsidian.json`
  after the app started leaves it unknown; `obsidian://open?path=` then raises a
  "Vault not found" modal that blocks every later CLI call. Run `restart` after
  registering, and after deregistering so a stale entry cannot linger.
- **Leaving restricted mode reloads the app.** During that reload the CLI knows
  no commands and answers `Command "dev:console" not found`. Poll
  `plugins:restrict` until it reports off before running anything else.

## The four traps

1. **Exit code is meaningless.** `obsidian` exits 0 on failure. Parse output and
   treat a line matching `^\s*Error:` as failure.
2. **`eval` prints `=> <value>`.** If the marker is missing, the eval failed even
   though something was printed. Never parse the whole stdout as the value.
3. **Console lines are prefixed.** They arrive as `14:25:39 [ERROR] message`, so
   `output.includes("Error:")` is always false. Parse `[LEVEL]` and filter.
4. **Everything is asynchronous.** A plugin's settings tab is registered after
   `loadSettings()` resolves; `window.<api>` appears after `onLayoutReady`;
   DOM appears after a frame. Poll with a deadline; never `sleep(300)` and
   assert.

## Recipes

**Wait for a plugin to be loaded**

```js
const state = await poll(
  () => evalJs(`app.plugins.getPlugin('my-plugin') ? 'loaded' : 'null'`),
  (v) => v === "loaded", 40,
);
assertEqual(state, "loaded", "plugin loaded after reload");
```

**Open a settings tab reliably**

```js
evalJs("app.setting.open(); 'ok'");
evalJs(`app.setting.openTabById('my-plugin'); 'ok'`);
const active = await poll(
  () => evalJs(`(app.setting.activeTab?.id === 'my-plugin') ? 'yes' : 'no'`),
  (v) => v === "yes",
);
// Obsidian 1.16+ renders the body lazily, and into a transient element when the
// modal is popped out — drive display() and read the tab's own container.
evalJs(`app.setting.activeTab.display(); 'ok'`);
const rows = evalJs(`app.setting.activeTab.containerEl.querySelectorAll('.setting-item').length`);
```

**Declarative (1.13+) tabs: `display()` is the wrong drive.** Calling
`display()` renders the legacy fallback; a check written that way never touches
`getSettingDefinitions()`. To assert the declarative root, open the tab and call
`update()` instead (it re-renders from the definitions and restores declarative
content after any earlier `display()`):

```js
ctx.evalJs(`app.setting.open(); app.setting.openTabById('${ctx.pluginId}'); 'ok'`);
await ctx.sleep(300);
ctx.evalJs(`(function(){ var t = app.setting.activeTab; if (typeof t.update === 'function') t.update(); return 'ok'; })()`);
// then read: .setting-item.mod-toggle, .setting-item-heading, .mod-navigable,
// .mod-navigable .setting-item-value
```

Synthetic `click` / `pointerdown` / `keydown Enter` on a `.mod-navigable` page
row does not navigate; assert the entries and their counts on the root, and
leave page content to the slug's `render` unit tests.

Also note: when a JS regex literal is written through a Python string into a
check file, keep **one** backslash before `\d` (a doubled backslash turns it
into a literal `\d` and the assertion silently never matches).

**Click a toggle and prove it persisted**

```js
evalJs(`(function(){ var el=app.setting.activeTab.containerEl
  .querySelector('.setting-item .checkbox-container'); el.click(); return 'clicked'; })()`);
await sleep(400);                                  // saveSettings is async
const data = JSON.parse(await readPluginFile("data.json"));
assertEqual(data.someSetting, expected, "data.json after click");
```

**Assert a command opened a modal**

```js
vaultCli("command", `id=${pluginId}:my-command`);
await sleep(400);
const count = Number(vaultCli("dev:dom", "selector=.modal .my-modal", "total").stdout);
if (count < 1) fail("modal not in the DOM after the command");
```

Close it through the DOM so the keymap scope is released. Clicking the close
button is not enough for every modal, so send Escape as well:

```js
evalJs(`(function(){
  document.querySelectorAll('.modal .modal-close-button, .modal .mod-cancel').forEach(function(b){ b.click(); });
  document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',keyCode:27,bubbles:true}));
  return document.querySelectorAll('.modal').length;
})()`);
```

**Never let one check inherit another's modal.** A modal left open makes the next
check read stale inputs and report a wrong value, which looks like a plugin bug.
Start every modal check from a clean screen, and open the modal from scratch
rather than assuming it is still there:

```js
async function ensureNoModal(ctx) {
  for (let i = 0; i < 10; i++) {
    if (Number(ctx.evalJs("document.querySelectorAll('.modal').length")) === 0) return;
    closePanels(ctx);
    await ctx.sleep(250);
  }
  ctx.fail("a modal stayed open; the next check would read stale inputs");
}

async function openAddModal(ctx) {
  await ensureNoModal(ctx);
  ctx.vaultCli("command", `id=${ctx.pluginId}:AddBetaPlugin`);
  await ctx.poll(() => ctx.evalJs("document.querySelectorAll('.modal .brat-modal').length"),
                 (v) => Number(v) >= 1, 24);
}
```

**Capture console errors, with an allowlist**

```js
const { stdout } = vaultCli("dev:console", "level=error");
const errors = parseConsole(stdout).filter((e) => e.level === "ERROR");
const allow = (config.e2e.allowConsoleErrors || []).map((p) => new RegExp(p));
const unexpected = errors.filter((e) => !allow.some((re) => re.test(e.message)));
if (unexpected.length) fail(`unexpected console errors: ${unexpected[0].message}`);
```

Allowlist real noise (a fixture's deliberate 404, another plugin's warning)
rather than ignoring the whole check. A check that cannot fail is not a check.
For warnings, query `dev:console level=warn` separately and fail only lines
naming your plugin, not warnings emitted by other plugins in the vault.
`dev:console level=debug` returns the entire debug buffer; printing or dumping
it can stall the runner. Keep capture on in the background and inspect debug
only in a bounded way, never by requesting the full buffer.

**Read a file the plugin wrote**

```js
const data = JSON.parse(await ctx.readPluginFile("data.json"));
```

**Take a screenshot for a failure report**

```bash
obsidian vault="…" dev:screenshot path=/tmp/failure.png
```

## Failure surfaces to avoid

- **A wedged CLI child ignores SIGTERM.** `spawnSync(..., {timeout})` sends
  SIGTERM and then waits forever if the child does not exit, which turns one bad
  call into a frozen run. Pass `killSignal: "SIGKILL"` and check
  `result.signal` before reading stdout.
- **A watch build never returns.** `esbuild.context()` + `context.watch()` used
  by `build:dev` in most plugin repos blocks the runner indefinitely. Point
  `build.script` at a one-shot script and bound the build with a timeout anyway.
- Asserting on the whole `dev:console` buffer: other plugins in the vault write
  there. Filter by level, and prefer an ephemeral vault where only your plugin
  exists.
- Asserting on a class name another plugin also uses (`mod-warning`, `notice`):
  scope selectors to your own container.
- Testing network paths live. Stub or opt in with `--network`; a live GitHub
  call makes the suite flaky and rate-limited.
