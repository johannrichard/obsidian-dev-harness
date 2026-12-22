# Work records

A change leaves three records. They belong where the change is discussed, not in
the diff: an issue and a pull request already have a home for them, and dated
files accumulate in a repository that never asked for them.

| Record | Content | Where |
|---|---|---|
| `spec` | request, numbered success criteria (SC1...), assumptions, boundaries, out-of-scope | the issue, before a pull request exists |
| `key-tests` | SC to KT mapping, observable behaviour, level, file or command, expected RED | the issue or the draft pull request |
| `verification` | commands, actual output, criterion-by-scenario results, changed files, limits | the pull request, pinned to the commit tested |

Preserve the SC and KT identifiers across all three.

## Modes

`harness record` reads `records` from `.obsidian-dev-harness.json`, which the
harness derives from the `origin` remote:

- `artifacts` — github.com. A Markdown document on the issue or pull request,
  updating in place when republished under the same name.
- `tracker` — any other host. An issue body or a comment on the merge request.
- `files` — no remote. `docs/specs`, `docs/plans`, `docs/verification`.

Override with `--records artifacts|tracker|files`; it is written to the state
file on the next `init --apply` or `upgrade --apply`.

## Publishing

```bash
node <skill>/scripts/harness.mjs record spec --issue 42 --body-file spec.md
node <skill>/scripts/harness.mjs record key-tests --issue 42 --body-file kt.md
node <skill>/scripts/harness.mjs record verification --pr 77 --body-file v.md --commit <full-sha>
```

- `--pr` takes a number or URL; without it the current branch's pull request is
  used (`gh pr view`).
- `--name` overrides the artifact name; the default is the record kind. Names
  can hold letters, numbers, spaces, periods, hyphens and underscores, and must
  start and end with a letter or number - a name of digits only is read as an
  artifact number by `edit` and `delete`.
- `--commit` takes a short SHA and expands it with `git rev-parse`; the API
  needs a full 40- or 64-character OID. Without it the artifact follows the pull
  request's head commit, which is wrong for a verification record published
  later.
- `--attach a.png,b.mp4` adds images or video to a Markdown artifact.
- `--dry-run` prints the `gh` invocation and publishes nothing.

On the comment route the harness marks its own comment (`<!-- odh-record <name> -->`)
and edits it on the next run, so republishing a spec replaces it instead of
posting a second copy. Two marked comments for one name is a failure, and
`record` reports it as one.

### Testing the comment route

The route is testable without GitHub: put a script named `gh` first on `PATH`.
It answers `repo view --json nameWithOwner`, prints a JSON array for
`api repos/<slug>/issues/<n>/comments`, and appends its argv to a log file. Seed
the array from `[{ id: 4242, body: "<!-- odh-record spec -->\nold" }]` to simulate
an existing record, or `[]` to simulate none. Then assert on the log: the first
run must contain `issue comment <n>`, the second must contain
`--method PATCH repos/<slug>/issues/comments/4242` and no second
`issue comment`. A test that only counts comments cannot tell an edit from a
delete-and-repost.

Read back, never trust the exit code: `record` posts, then re-lists and counts
marked comments, and a count above one fails the command even though both `gh`
calls returned 0.

## What an artifact does not do

An artifact is a record of what was written, not of what was agreed. Approval is
a human comment on the issue or pull request; the next record states the approval
date. Record the date and nothing else about the channel: not the application the
approval came through, not the client, not the device. A presenter who publishes
its own "approved" line proves nothing.

## The preview's limits

Pull request artifacts are in public preview on GitHub.com: the feature is
enabled per user under Feature preview, and it can change. Publishing needs the
REST API, the `gh-pr-artifact` extension, GitHub MCP Server 2.3.0 or later, or a
workflow. GitHub's reference documents no size or retention limit; do not assume
one. Issue artifacts exist in the web interface, but the CLI this harness drives
(`gh` 2.101.0) has no `issue artifact` subcommand, so an issue record is posted
as a comment.

Artifacts are not cloned, grepped or diffed with the repository, and they
disappear from view if the preview is withdrawn. That is acceptable for one
change's evidence and wrong for a contract that outlives the pull request - use
`records: files` there.
