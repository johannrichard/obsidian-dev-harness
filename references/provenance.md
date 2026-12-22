# Provenance: what is verified, inferred, or untested

This skill was built from a real engagement, not from an idealised template. It
is worth knowing which parts carry evidence.

## Verified on this machine

- **BRAT's harness works.** In `TfTHacker/obsidian42-brat` (`beta`): unit suite
  green on the branch it was built on (95 → 105 tests as the suite grew),
  `typecheck` and `build` passed, e2e ran 18 checks against a live Obsidian, and
  the PR gate (`check-pr-tests.mjs`) passed and failed as designed across the
  dependabot and contributor PRs that session. Source: session `local-be38f4a…`
  and the repo's `scripts/`, `tests/`, `.github/workflows/pr-tests.yml`.
  (Note: after PR #210 merged into `beta`, that branch's suite is red — 
  `obsidianTypings.test.ts` expects the official 1.13.4 typings while the local
  shim is still present. Not caused by this skill; a live example of what the
  harness catches.)
- **The Sandbox is not pristine.** `~/Library/Application Support/obsidian/
  Obsidian Sandbox` holds 15 community plugins and 593 MB (measured
  `community-plugins.json` + `du -sh` on 2026-12-20). Forum: reset only via
  Help → Open Sandbox Vault, added files/plugins persist
  (`forum.obsidian.md/t/restore-sandbox-vault-ii/75886`).
- **Vault registry shape.** `obsidian.json` with `vaults[id] = {path, ts, open}`
  read directly; `obsidian vaults verbose` lists name/path. Community tools
  register vaults the same way (`Physics-of-Data/obsidian-open-vault`,
  `Bip901/obsidian-cli`).
- **CLI behaviours.** `obsidian --help` on this machine; `dev:console` needs
  `dev:debug on` and prints `Error: Debugger not attached.` while exiting 0;
  `vault=` must be first; `dev:console level=error|clear|limit=`.
- **The false greens.** A `dev:console` check for `Error:` never matches
  (`[ERROR]` prefix) — observed in BRAT's own e2e. A test file whose only import
  is unused bundles to nothing and `node --test` reports it as a pass —
  reproduced in this skill's selftest before the guard was added.
- **The selftest.** 36 cases green, including four that execute the generated
  runner against real esbuild (fixture `node_modules` symlinked from BRAT's).

## Taken from the engagement, generalised

- Two-layer split and the TDD policy wording — from BRAT's `AGENTS.md`
  `## Testing`, which itself came from the user's instruction that a human
  review the failing test before implementation. The specification and key-test
  gates follow the same repository's later workflow (`docs/specs/`,
  `docs/plans/`, `docs/verification/`).
- Sandbox safety rules (name check, `realpath`, read-then-write restore, restore
  in `finally`) — from an incident where a probe build overwrote the sandbox's
  real plugin and had to be restored byte-for-byte.
- Conventional Commits, sentence-case UI, `setHeading`, no `innerHTML`,
  `normalizePath` for user paths — from BRAT's `AGENTS.md`; kept out of the
  managed block so a repo's own conventions win.

## Inferred, not verified

- **Persistent vault mode** is designed from the workflows it must support
  (mirror/index plugins). It has filesystem-level tests (reuse keeps data,
  reset wipes notes) but has not been run against a live app end to end.
- **`--seed sandbox`** resolves the vault by name from the registry; on a
  machine without a vault of that name it fails with a message. Not exercised
  against a real Sandbox copy.
- **Windows/Linux registry paths** follow Obsidian's documented data locations
  but only the macOS branch has been exercised.
- **`--restore-previous`** assumes the newest-`ts` registry entry is the vault
  the user was in. Obsidian sets `open: true` on several entries, so `ts` is the
  best available signal; it is a heuristic, not a contract.

## Not addressed

- Mobile e2e. Obsidian's CLI targets desktop; mobile stays manual.
- Testing the *Obsidian app* itself, as opposed to a plugin.
- Themes (BRAT supports them; the harness is plugin-shaped).

## Upstream research that informed this

- Agent-skills authoring practice (SKILL.md length, progressive disclosure,
  description-as-trigger, scripts over prose for fragile steps, eval both
  trigger and output): platform.claude.com agent-skills best practices,
  agentskills.io specification and evaluation guidance, agents.md.
- Nous Research on harnesses (skills as living Markdown the agent revises;
  frozen baselines over review; briefs that name files, interfaces and checks;
  "subagents know nothing"; one self-contained script per eval; halt on
  infrastructure errors rather than scoring them wrong): the "Refactoring Hermes
  with 1,393 agents" post, the Hermes 4 technical report (arXiv 2508.18255),
  `NousResearch/hermes-agent` `AGENTS.md`/`SOUL.md`, and the Hermes delegation
  docs.
- Copilot's own Obsidian work (session history, June–July 2026): an
  `obsidian-plugin-deploy` skill with `check.sh`/`build.sh`/`install.sh`, the
  observation that `plugin:reload` removes the need for `.hotreload`, and the
  declarative-settings dual-mode pattern.

Claims from model-generated research digests were re-checked against files and
commands before being relied on; where a claim could not be checked, it is
listed above as unverified rather than silently adopted.
