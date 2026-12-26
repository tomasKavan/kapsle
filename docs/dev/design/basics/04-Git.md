# Git rules

Trunk-based: one protected branch, short-lived work branches, squash merge. No `develop`, no
long-lived feature branches — with several agents working in parallel, a branch that lives for days
rots, and resolving the conflicts is expensive and error-prone.

Planning and issues are in [`05-Planning`](05-Planning.md), the agent pipeline in [`06-Pipeline`](06-Pipeline.md), CI in [`07-CI`](07-CI.md).


## 1. Branches and commits

### 1.1. Protected branch

`main` is the only protected branch. Pull request required, **one approval** (the Controller agent; the maintainer merges his own PRs), no direct pushes, no force-push, all required checks green, linear history, **squash merge only**, branches deleted on merge.

### 1.2. Work branches

Work branches are `<type>/<issue>-<slug>`.

```
feat/42-modbus-rtu-framer
fix/87-stale-frame-desync
chore/12-dependency-cruiser-config
docs/33-compatibility-page
test/51-address-tables
design/18-values-and-schemas
```

`<issue>` is the number of the leaf Task, or of the Design issue for a `design/` branch ([`05-Planning`](05-Planning.md)).

### 1.3. Updating a branch

Update a branch by rebasing on `main`, never by merging `main` into it. Merge commits defeat the linear history requirement and make the squash diff unreadable.

### 1.4. Commits

Conventional Commits, enforced by `commitlint`, scoped to the package:

```
feat(modbus-kit): add t3.5 inter-frame pacing to the RTU port
fix(module-sdk): reject a schema ref that points to itself
test(hw-definitions): cover the load check of the definition loader
chore(hw-definitions): regenerate address tables
```

`feat!:` or a `BREAKING CHANGE:` footer for breaking changes. **The wire API is the public
contract** — renaming a JSON field is breaking even if no TypeScript type changed.

### 1.5. Agent commits

In the agent pipeline ([`06-Pipeline`](06-Pipeline.md)) agents branch, commit and open PRs themselves, under the `kapsle-agent` GitHub App. Every commit ends with the trailer `Agent-Role: <role>`; CI reads it ([`07-CI`](07-CI.md) §2).

## 2. Pull requests

### 2.1. Size

One issue, one PR, one concern. If the description needs the word "also", split it. Keep PRs small: a 2000-line PR from an agent cannot be meaningfully reviewed, which means the review gate has silently stopped working.

### 2.2. PR body

The PR body is the primary artifact, because the Controller reviews from it and writes no code. Required:

```markdown
## What
One paragraph. What changed and why. Ends with `Closes #<task>`.

## How verified
Evidence for each acceptance criterion of the Task: test title or command output. Which tier.

## Coverage matrix
The matrix of [`06-Pipeline`](06-Pipeline.md) §2.

## Dependencies
Only if a `package.json` changed. One line per new dependency:
- prettier — formats code, so style is never a review topic — MIT — last release 2026-11

## Checklist
- [ ] Tests added or updated (docs/dev/design/basics/03-Testing.md)
- [ ] User docs updated, or nothing user-visible changed
- [ ] No changes to fixtures/captured/ (or explained above)
```

## 3. Changesets

Every PR that changes behaviour includes a changeset. CI fails without one, except for `chore` and `docs`. Versions and the changelog are generated ([`08-Release`](08-Release.md) §2), never hand-edited. Pre-1.0 versioning is `0.x`, where `x` bumps for breaking changes, since the wire contract is still being established. All packages share one version. Prereleases go out as `next`.

## 4. Commit hygiene

Never commit generated output without the generator change that produced it. Never commit a `.only`, or a skipped test without an issue link. Never commit secrets, rig IP addresses or SSH keys — `rig.yaml` in the repo uses placeholders, and the real one lives on the test host.
