# Contributing

Read `AGENTS.md` at the repository root. It is authoritative for this
repository and reuses the gate vocabulary of the policy the harness installs
into plugin repositories (`templates/AGENTS-testing.block.md`).

## Test first

Run the baseline before editing:

```bash
node scripts/selftest.mjs --deps /path/to/node_modules
```

The selftest builds throwaway plugin repositories and runs the harness CLI
against them. Template tests install the template into a fixture and assert the
resulting files or execute the installed copy. A named selftest case is a key
test (KT) in this repository.

A template change is a behaviour change. Give it a numbered success criterion
and a selftest case that fails first.

## Workflow

1. **Gate 1 — specification.** Publish the spec with numbered SC entries on the
   issue and wait for human approval.
2. **Gate 2 — key-test mapping.** Publish the SC → KT mapping on the issue and
   wait for human approval.
3. Write the approved selftest case. Run it and observe the expected failure.
4. **Stop at RED for human review.** Implement after explicit confirmation.
5. Make the minimum change that reaches **GREEN**. Run the full selftest with
   `--deps`; execution cases must not be skipped.
6. Publish the verification record on the pull request, pinned to the tested
   commit. Include commands, actual output, results by SC and KT, changed files
   and limitations.

Policy changes belong in `AGENTS.md` itself: this repository has no
`manifest.json`, so `harness init` and `harness upgrade` refuse to run here and
no managed block could install one for us. Edit the skill copy first, then sync:

```bash
node scripts/sync-repo.mjs --check
```
