# House style for everything this harness writes

Every file the harness generates is prose somebody has to read: `AGENTS.md`,
`CONTRIBUTING.md`, the PR gate's failure messages, this skill. Apply Strunk's
rules (`elements-of-style:writing-clearly-and-concisely`) to all of it, and to
the PR comment or handoff note you write when the work is done.

## Where the rules come from

The skill is vendored upstream as `obra/the-elements-of-style`, skill
`skills/writing-clearly-and-concisely`, on top of William Strunk Jr.,
*The Elements of Style*, 1918 ([Project Gutenberg #37134](https://www.gutenberg.org/ebooks/37134)).
The authoritative text is Strunk's; the skill compresses it for agents. When a
repo has no skill loader, vendor it rather than paraphrase it:

```bash
git clone --depth 1 https://github.com/obra/the-elements-of-style /tmp/eos
mkdir -p .agents/skills/writing-clearly-and-concisely
cp /tmp/eos/skills/writing-clearly-and-concisely/* .agents/skills/writing-clearly-and-concisely/
```

`SKILL.md` holds the rules and `elements-of-style.md` the full text (~12k tokens).
Commit the copy only if the project chooses to vendor the skill; otherwise leave
it untracked. Read `elements-of-style.md` only while editing prose.

## The rules that matter most here

- **Use the active voice.** "The runner refuses an unmarked vault", not "an
  unmarked vault is refused by the runner". Exceptions: when the actor is unknown,
  or when the receiver is the point.
- **Put statements in positive form.** "The suite must pass" beats "the suite
  must not fail". Say what is true, not what is not.
- **Omit needless words.** "It is worth noting that" — cut. "Begin by running" —
  "run". "In order to" — "to". Every hedge that adds no meaning costs the reader
  attention.
- **Use definite, specific, concrete language.** "Fails in 291 ms with
  `EMPTY SUITE`", not "may not work correctly". Name the file, the command, the
  exit code.
- **Keep related words together.** Subject near verb, modifier near what it
  modifies. "The runner always deletes the vault it created", not "the runner
  always deletes the vault it created" broken across a parenthetical.
- **One topic per paragraph, topic sentence first.** A reader skimming the first
  sentence of each paragraph should get the argument.
- **Emphatic words go last.** End on the rule or the consequence, not on a
  qualifier.
- **One tense.** Instructions are imperative present: "Run the suite." Reports
  are past: "The suite failed in 291 ms."

## Mechanics this project settles

- Imperative for instructions, `we` only when a human is the actor.
- Backticks for anything the reader can type: paths, flags, commands.
- Sentence case in headings and UI text; no exclamation marks.
- No praise, no apology, no "simply", "just", "obviously", "of course".
- Numbers as figures when they are the point (`104 tests`, `291 ms`, `3 of 15`).
- A test name states the behaviour: `rejects an empty repository without a
  network call`. It is a sentence, so it gets no trailing period.
- A failure message states what broke and what to do: `EMPTY SUITE: tests/unit/x.test.ts
  registers no tests — add a test or delete the file`. Never "something went wrong".

## Apply it where it is read

| Text | Audience | Rule of thumb |
|---|---|---|
| `AGENTS.md` block | future contributors and agents | a rule per bullet, reason attached, no history |
| `CONTRIBUTING.md` | a newcomer's first hour | number the steps; state prerequisites first |
| Gate and runner messages | someone staring at a red build | what broke, where, what to do |
| `SKILL.md`, `references/` | the next agent run | facts and constraints, no narration of how they were learned |
| PR comment, handoff note | a maintainer deciding whether to merge | lead with what changed and what is verified; gaps last, plainly |
| Commit message | someone reading `git log` in a year | what changed and why, imperative subject, no fluff |

## Before you ship prose

1. Cut the first sentence of any paragraph that only announces the paragraph.
2. Replace every passive verb you can name an actor for.
3. Delete every adverb that does not change the meaning.
4. Read the failure messages aloud. If they sound like an apology, rewrite them.
5. Check that no sentence claims something you did not verify.
6. Run every command you document. A copy-paste snippet that was never executed
   is a guess with a code fence around it; confirming it takes one call and
   spares the reader a broken install.
