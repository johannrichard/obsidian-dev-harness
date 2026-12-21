# Release and CI

How a harness change reaches other repos, and how the harness proves itself on a
machine that has never run Obsidian.

## The two artefacts

The skill directory and the public repository are the same files. A change ships
twice, so the repository is the release and the skill follows it. Mirror with the
script rather than by hand — `node scripts/sync-repo.mjs` copies every file the
skill has, and `--check` names the ones that differ — then copy
`templates/install.sh` → `install.sh` at the repo root, the one file the script
leaves alone because it lives under a different name there.

`HARNESS_VERSION` in `scripts/harness.mjs` and `version` in `SKILL.md` move
together. Installed repos report the former from `audit`; the skill frontmatter
is what the agent reads.

## Install URLs

| URL form | Stable? | Use for |
|---|---|---|
| `raw.githubusercontent.com/<owner>/<repo>/<tag>/install.sh` | yes, a tag never moves | pinning, docs, CI |
| `raw.githubusercontent.com/<owner>/<repo>/main/install.sh` | catches up minutes after a push | the convenience one-liner |
| `github.com/<owner>/<repo>/releases/latest/download/install.sh` | **no** | avoid |

A release asset re-uploaded with `--clobber` 404s at
`releases/latest/download/…` while the API still reports `state=uploaded` and
the right size. The installer is the one artefact that must never sit behind a
cache or an asset quirk: serve it from a tag ref.

`install.sh` itself fetches the source tarball from
`codeload.github.com/<owner>/<repo>/tar.gz/refs/tags/<ref>` or
`…/refs/heads/<ref>`. `refs/<ref>` resolves to neither and 404s — try the tag
first, then the branch, since a repository should vendor a version.

## Release checklist

1. Change and test in the skill: `node scripts/selftest.mjs --deps <node_modules>`
   green, execution cases not skipped.
2. Mirror into the repository (`node scripts/sync-repo.mjs`, then
   `templates/install.sh` → `install.sh`) and read the diff — the mirror is where
   `SKILL.md`, templates and `install.sh` drift apart.
3. Bump `HARNESS_VERSION` and the skill `version`; commit; tag `vX.Y.Z`; push the
   tag; `gh release create vX.Y.Z`.
4. Prove it as a stranger would, in a **fresh** throwaway fixture plugin repo
   (its own `package.json`, `manifest.json`, one `src/*.ts`): download the tag's
   installer to a file, run `bash /tmp/odh-install.sh init --apply`, then delete
   `.odh/` and run `node scripts/odh.mjs audit --fetch` to prove the self-heal
   path. A fixture installed from an older copy carries an older shim whose
   baked-in install URL cannot test the new one.
5. `curl` the tag URL and compare its size with the repo file — a mismatch means
   the tag was cut before the last edit.

`audit` exiting 1 after a successful `--fetch` is correct when the fixture has
real gaps (no `versions.json`); read the gap list, not the exit code alone.

## CI for the harness repo

Ubuntu and macOS, Node 20 and 22, four legs, `fail-fast: false`. The only
tricky part is `--deps`: the selftest needs a `node_modules` containing
`esbuild`, or its execution cases report **skipped**.

```yaml
      - name: Install esbuild for the execution cases
        run: npm install --no-save --no-audit --no-fund --prefix "$RUNNER_TEMP/deps" esbuild

      - name: Selftest
        run: node scripts/selftest.mjs --deps "$RUNNER_TEMP/deps/node_modules"
```

`--prefix` creates the directory; the harness repo needs no `package.json` for
it. The harness itself is never published to npm.

## Proving the CI machine locally

A developer machine with Obsidian installed hides every code path that assumes
the app or its registry exists. Reproduce CI's clean machine by moving `HOME`:

```bash
mkdir -p /tmp/empty-home
HOME=/tmp/empty-home node scripts/selftest.mjs --deps <node_modules>
```

Everything the harness derives from the home directory (vault root, registry
path, backups) lands in the empty home. A case that passes with a real home and
fails here is a false green; the fix belongs in the tool, not in a skip. The
first run of this check found `odh-vault destroy` refusing cleanup because
`obsidian.json` did not exist — a machine that never launched Obsidian could not
remove its own test vault.

## CI for consumer repos

The `pr-tests.yml` template installs the harness when the repo does not vendor
it, so a `.gitignore`d `.odh/` cannot silently skip the gate:

```yaml
      - name: Ensure the harness is installed
        run: |
          if [ ! -f .odh/harness.mjs ]; then
            curl -fsSL "$ODH_INSTALL" -o /tmp/odh-install.sh
            bash /tmp/odh-install.sh init --apply
          fi
```

The same rule holds for consumer CI as for the installer script: fetch from a
tag ref, not a release asset.

### When the repo already has a workflow

`pr-tests.yml` is managed only when it carries the `@odh:template` header. A repo
with its own workflow gets a note ("present but not harness-managed") and is left
alone, so merging the step is a hand edit — add the `curl` step after dependency
installation, before the gate that needs `scripts/check-pr-tests.mjs`.

Verify the edit three ways, because a workflow cannot run until it is pushed:

1. Parse it: `ruby -ryaml -e 'd=YAML.load_file(".github/workflows/pr-tests.yml"); puts d["jobs"].size'`.
2. Run the shell block in the repo: with `.odh/harness.mjs` present it must print
   nothing and change nothing.
3. Run it where the harness is absent: `rsync -a --exclude node_modules --exclude .odh --exclude .git <repo>/ /tmp/copy/`,
   then the same block, then `node scripts/odh.mjs audit`. **Copy every required
   piece** — leave out `versions.json` and audit reports a gap that belongs to
   your copy, not the repo. Check the repo before you believe the failure.

## The skill copy and the repository

Two trees hold this text: the repository, which is canonical, and the skill
directory, which is a copy kept so the harness installs without a network call.
Nothing about a directory reminds you to update the other one, so run the check
before every tag:

```bash
cd ~/.hermes/skills/obsidian-dev-harness
node scripts/sync-repo.mjs --check      # exits 1 and names the files out of step
node scripts/sync-repo.mjs              # copies the skill over the clone
```

A `missing in repo` line means the skill learned something the repo has not
published yet. Repo-only files (`README.md`, `LICENSE`, `install.sh`) are listed
as information: the repo may carry material the skill has no use for, but it may
not lack anything the skill has.

The check compares a specific clone: pass its path, or set
`ODH_REPO_SYNC_DIR`, or accept the default under
`~/.hermes/cache/scratch/odh-repo`. It cannot run in CI — CI has no skill
directory — which is why it belongs in the release steps above, not in the
selftest.
