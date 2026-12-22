# Working with subagents: route, brief, verify

A harness engagement is mostly mechanical work with a few reasoning-heavy
decisions. Delegating badly costs more than doing it: a cheap model rewrites a
template it half-understood, or a premium model spends a fortune reformatting a
table. Route by *what the task needs*, not by how important it feels.

## The routes

| Route | Strength | Cost | Use for |
|---|---|---|---|
| `scout` (default) | fast, cheap, 1M context | lowest | lookups, "where is X", brainstorming, reading many files, quick Q&A |
| `scribe` | structuring, extraction | low | turning messy input (transcripts, PR threads, CLI dumps) into Markdown/tables; first-pass summaries; metadata extraction |
| `analyst` | holds several things at once | high | contradictions between sources, adjudicating a design choice, synthesising multiple notes, "does this hold up?" |
| `coding` | edits a repo and must make tests pass | high | multi-file implementation, porting a runner, fixing a failing suite |
| `editor` | prose judgement | high | the last mile on human-facing text: PR comments, docs, release notes |
| **you** | full context of the conversation | — | anything that needs what was said five minutes ago |

## Decision rules

1. **Start cheap.** If `scout` can answer it in one call, it is not a delegation,
   it is a lookup — do it inline.
2. **Delegate volume, not judgement.** Twenty files to classify: delegate.
   One decision that changes the design: keep it.
3. **Escalate on failure, not on doubt.** Retry a failed cheap call once with a
   sharper brief; then move up one route. Looping on a cheap route hoping for a
   different answer wastes more than the premium call would have.
4. **Never delegate the verification of your own claim** to the route that
   produced it. A child asked to "check the template works" will report that it
   does. Run it yourself.
5. **The child knows nothing.** No conversation, no memory of this repo, no idea
   why the constraint exists. Every brief carries: goal, absolute paths, the
   constraint, the definition of done, the output shape.
6. **Ask for evidence, not adjectives.** "List the failing command and its exit
   code" beats "confirm it works". Require file:line for code findings.
7. **Cap the return.** Long child reports are context you pay for twice. Ask for
   a table, a schema, or "max 800 words, no praise".

## Brief template

Write shell and code snippets in a brief with a plain placeholder such as
`<plugin-id>`, never a brace token like the shell form of a variable name: the
delegation call rejects a brief that looks like it holds an unexpanded template
marker, and you lose the round trip. A child cannot ask what you meant, so add a
tie-breaker for ambiguity — "if this is unclear, choose the behaviour that cannot
delete a user's data and say what you chose" — instead of leaving the decision
silent.

```
Goal:        one sentence, outcome-shaped
Context:     repo path, current state, what was already tried, the constraint
              that must not be broken (e.g. "never write into an existing vault")
Inputs:      absolute paths / commands to run
Do:          the steps, or the question, precisely
Done when:   the observable condition (tests green, file exists, audit exits 0)
Return:      exact shape (table|JSON schema|file list), and the length cap
Do not:      side effects that are not allowed (no pushes, no registry edits)
```

## For this skill specifically

- **Template edits → `coding`.** It runs the suite; ask it to prove the change
  with `node scripts/selftest.mjs --deps <node_modules>` and paste the summary.
- **Reviewing the harness → `coding`** with an explicit "report only, do not
  modify" instruction and a `--no-register` constraint so a probe cannot touch
  the user's vault list. Then verify each finding yourself before acting — in the
  last review, 3 of 15 findings were wrong or unfixable.
- **Digesting a forensics dump → `scribe`.** It structures; it must not decide
  what is true. Every rule it proposes gets re-checked by you.
- **Deciding whether a rule contradicts an existing one → `analyst`.** Send both
  texts, not your conclusion.
- **Writing the PR comment or the user-facing summary → `editor`.**

## Verifying a child's work

A subagent summary is a self-report, not a fact. Before you repeat it:

- external side effect (push, install, publish) → fetch the artifact and check it;
- file written → read it;
- tests pass → run the command and read the summary line;
- "fixed the flake" → run the suite twice.

If you cannot check it, say "reported by the subagent, unverified" — do not launder
a claim into a result.

**Read the whole summary, including the footnote that contradicts the headline.**
A child can open with "completed", list its files, and only at the end report that
a write was refused or blocked — the run is not done, and the missing file is the
one that carries the policy. Look for a "could not", "blocked" or "needs
approval" line before you repeat the success. The reverse also happens: a child
edits prose, a later edit of yours changes the wording its new assertion pins
(`create-once` versus `Create-once`), and the suite goes red after the child was
verified green. Run the suite yourself after every touch, and when an assertion
fails on capitalisation or phrasing, make the assertion tolerant rather than
bending the prose to match a test.
