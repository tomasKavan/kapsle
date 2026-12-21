# Git, issues and CI rules

Trunk-based: one protected branch, short-lived work branches, squash merge. No `develop`, no
long-lived feature branches — with several agents working in parallel, a branch that lives for days
rots, and resolving the conflicts is expensive and error-prone.

## 1. Branches and commits

### 1.1. Protected branch

`main` is the only protected branch. Pull request required, **one approval** (the Controller agent; the maintainer merges his own PRs), no direct pushes, no force-push, all required checks green, linear history, **squash merge only**,branches deleted on merge.

### 1.2. Work branches

Work branches are `<type>/<issue>-<slug>`.

```
feat/42-modbus-rtu-framer
fix/87-stale-frame-desync
chore/12-dependency-cruiser-config
docs/33-compatibility-page
test/51-generated-address-tables
design/18-values-and-schemas
```

`<issue>` is the number of the leaf Task, or of the Design issue for a `design/` branch ([`06-Planning`](06-Planning.md)).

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

In the agent pipeline ([`05-Process`](05-Process.md)) agents branch, commit and open PRs themselves, under the `kapsle-agent` GitHub App. Every commit ends with the trailer `Agent-Role: <role>`; CI reads it ([`05-Process`](05-Process.md) §8).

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
The matrix of [`05-Process`](05-Process.md) §2.

## Dependencies
Only if a `package.json` changed. Per new dependency: why, license, last release.

## Checklist
- [ ] Tests added or updated (docs/dev/design/basics/03-Testing.md)
- [ ] User docs updated, or nothing user-visible changed
- [ ] No changes to fixtures/generated/ or fixtures/captured/ (or explained above)
```

## 3. Issues

Work is tracked as issues ([`06-Planning`](06-Planning.md)): issue types, the `Dev process` field and blocked-by relations carry what labels do not; the stage of a Task is the field `Stage` ([`05-Process`](05-Process.md) §1.1). Every unit of agent work has explicit acceptance criteria. Labels:

| Group | Values |
|---|---|
| `area/` | a workspace package name (`modbus-kit`, `driver-kit`, `api-ws`, …), `ci`, `docs` |
| `risk/` | `high` (actuates hardware, or touches addressing or transport), `normal` |
| `state` | `needs-spec`, `needs-human` |
| other | `hardware-required` (unused until Tier 3 is enabled), `upstream-regression` |

### 3.1. Releasing a Feature or Bug

A Feature or Bug may be released to agents only if it states the acceptance criteria testably, the packages and roughly the files, the test strategy and tier, and links to the relevant design sections ([`06-Planning`](06-Planning.md) §6). Otherwise it is `needs-human`.

This gate matters more than any other process rule here. An underspecified issue handed to an agent does not produce a question — it produces confident, plausible, wrong code, and reviewing that costs more than specifying the issue would have.

### 3.2. `risk/high`

A `risk/high` issue must name a Tier 2 (simulator) or generated-table verification in its acceptance criteria, not just unit tests. A hardware (Tier 3) verification is not required until a milestone enables it.

## 4. CI

| Workflow | Trigger | Contents |
|---|---|---|
| `pr` | PR opened/updated | the gates of [`05-Process`](05-Process.md) §8 |
| `main` | push to `main` | everything in `pr`, plus a build of all packages |
| `hardware` | PR labelled `hardware-required`, or manual | Tier 3 on the rig, preceded by `rig loopback verify`. **Not required and not run** until a milestone enables it |
| `nightly` | schedule | soak, mutation testing on codecs and addressing, dependency audit |
| `release` | tag `v*` | build, publish to npm, GitHub release from changesets |
| `prerelease` | manual | publish under the `next` dist-tag |

`rig loopback verify` runs before the hardware tier (when enabled) so that a hardware failure tells you immediately
whether the rig or the code is wrong.

### 4.1. Red CI

If CI fails, fix the cause. Disabling a check, loosening a threshold or editing an expected value to go green is a blocking review comment. The fixture-drift check is required.

### 4.2. Changesets

Every PR that changes behaviour includes a changeset. CI fails without one, except for `chore` and `docs`. Versions and the changelog are generated, never hand-edited. Pre-1.0 versioning is `0.x`, where `x` bumps for breaking changes, since the wire contract is still being established. Alpha and beta go out under the `next` dist-tag.

### 4.3. Commit hygiene

Never commit generated output without the generator change that produced it. Never commit a `.only`, or a skipped test without an issue link. Never commit secrets, rig IP addresses or SSH keys — `rig.yaml` in the repo uses placeholders, and the real one lives on the test host.

### 4.4. Agent workflows
The workflows that run the agents are in [`05-Process`](05-Process.md) §9.
