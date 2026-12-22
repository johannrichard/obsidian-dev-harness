# Obsidian Dev Harness — contribution policy

This repository is the harness, not a plugin. Its suite is
`scripts/selftest.mjs`: cases build a throwaway fixture plugin repo, run
`scripts/harness.mjs` against it, and assert on the files produced and on the
behaviour of the generated harness. A case that cannot run reports SKIP and
never counts as a pass. Choose the cheapest check that observes the behaviour: a
structure check runs always; an execution check needs `--deps` and proves more.

## Specification and approval gates (mandatory)

For a non-trivial feature, behaviour change, or bug fix, get human approval for
both gates before writing production code or the first failing test. This is the
same policy the harness installs into plugin repositories
(`templates/AGENTS-testing.block.md`); only the test layer differs.

Records belong with the change, not in the working tree:

```bash
node scripts/harness.mjs record spec --issue <n> --body-file spec.md
node scripts/harness.mjs record key-tests --issue <n> --body-file key-tests.md
node scripts/harness.mjs record verification --pr <n> --body-file verification.md --commit <sha>
```

1. **Gate 1 — specification.** Write a versioned spec with numbered success
   criteria (SC1, SC2, ...), assumptions, boundaries, and an out-of-scope list.
   Publish it as the `spec` record on the issue, before any pull request. Stop
   and ask: "Approve this spec, or what should change?" Do not plan, write
   tests, or implement before approval.
2. **Gate 2 — key-test mapping.** Derive a key test (KT) for every success
   criterion. Here a KT is a named case in `scripts/selftest.mjs`, or an
   assertion in an existing generated-file check. Present the mapping line by
   line: SC to KT, the observable behaviour in the fixture (files produced, exit
   code, output line — never harness internals), the expected file and command,
   and the expected RED result. Publish it as `key-tests`. Stop and ask: "Do
   these key tests faithfully cover SC1 to SCn? Approve or request changes." No
   code starts before approval.

An artifact or a comment is a record, not a permission. The approval itself is a
human comment on the issue or pull request; inside the record you publish next,
state the approval date and nothing about the channel it came through - no
application, client or device name.

## Test-driven development (mandatory)

1. **Write the selftest case first**, named after the behaviour, asserting
   through the fixture and never on private helpers.
2. **Run it and watch it fail for the expected reason.** For a bug, the case
   must reproduce the bug.
3. **Stop at RED for human review** against the spec. Reviewing a test is
   cheaper and sharper than reviewing a diff. Wait for explicit confirmation;
   silence is not approval.
4. **Implement the minimum** that turns it green, then refactor under a green
   suite.
5. **Done means the whole suite is green**: `node scripts/selftest.mjs` exits 0.
   A change that affects generated-file execution is not done until
   `node scripts/selftest.mjs --deps <plugin-repo>/node_modules` runs the
   execution cases; a SKIP proves nothing.

## Template changes

A template change is a behaviour change, and the template is part of the key
test, not an afterthought. Four edits belong to one change:

1. the template file under `templates/`;
2. its entry in `TEMPLATES` in `scripts/harness.mjs`;
3. its path in the selftest's `apply installs every piece` list;
4. the bumped `v<n>` marker or header the upgrade engine reads.

Missing step 4 is the quiet failure: a repo whose installed marker equals the
shipped marker is never rewritten, so a body change without a bump reaches
nobody. The harness repository has no `manifest.json`, so `harness init` and
`harness upgrade` refuse to run here; policy for this repository lives in this
file, edited directly.

Small, unambiguous changes such as typo fixes and documentation-only edits skip
the gates. Any behaviour change still needs a success criterion and a test.

## Where things are documented

- `SKILL.md` — operator guide: installing, auditing, upgrading in a plugin repo.
- `CONTRIBUTING.md` — the workflow a contributor follows.
- `references/` — method and evidence: `work-records.md` (record formats),
  `architecture.md`, `migrating-e2e.md`, `e2e-cli-cookbook.md`,
  `release-and-ci.md`, `store-review.md`, `troubleshooting.md`.
