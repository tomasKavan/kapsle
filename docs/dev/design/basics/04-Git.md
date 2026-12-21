# Git, issues and CI rules

Trunk-based: one protected branch, short-lived work branches, squash merge. No `develop`, no
long-lived feature branches — with several agents working in parallel, a branch that lives for days
rots, and resolving the conflicts is expensive and error-prone.

## 1. Branches and commits

### 1.1. `main` is the only protected branch. 
Pull request required, **one approval** (the Controller agent; the maintainer where [`05-Process`](05-Process.md) §6 says so), no direct pushes, no force-push, all required checks green, linear history, **squash merge only**,branches deleted on merge.

### 1.2. Work branches are `<type>/<issue>-<slug>`.

```
feat/42-modbus-rtu-framer
fix/87-stale-frame-desync
chore/12-dependency-cruiser-config
docs/33-compatibility-page
test/51-generated-address-tables
```

`<issue>` is the number of the leaf Task ([`06-Planning`](06-Planning.md)).

### 1.3. Update a branch by rebasing on `main`, never by merging `main` into it.
Merge commits defeat the linear history requirement and make the squash diff unreadable.

### 1.4. Conventional Commits,
enforced by `commitlint`, scoped to the package:

```
feat(modbus): add t3.5 inter-frame pacing to the RTU port
fix(core): reset ds_mode to Simple when both DS bits are clear
test(hw-definitions): generate address tables for discontinued Neurons
chore(fixtures): regenerate address tables
```

`feat!:` or a `BREAKING CHANGE:` footer for breaking changes. **The wire API is the public
contract** — renaming a JSON field is breaking even if no TypeScript type changed.

### 1.5. Agents branch, commit and open PRs themselves.
Under the `kapsle-agent` GitHub App. Every commit ends with the trailer `Agent-Role: <role>`; CI reads it ([`05-Process`](05-Process.md) §8).

## 2. Pull requests

### 2.1. One issue, one PR, one concern. 
If the description needs the word "also", split it. Keep PRs small: a 2000-line PR from an agent cannot be meaningfully reviewed, which means the review gate has silently stopped working.

### 2.2. The PR body is the primary artifact, 
because the Controller and the maintainer review from it, and neither writes code. Required:

```markdown
## What
One paragraph. What changed and why. Ends with `Closes #<task>`.

## How verified
Which tests, which tier.

## Coverage matrix
The matrix of [`05-Process`](05-Process.md) §2.

## Dependencies
Only if a `package.json` changed. Per new dependency: why, license, last release.

## Design change
Only if this PR changes `docs/dev/`. What the design said, what it now says, and why. Approving this PR approves the new design.

## Checklist
- [ ] Tests added or updated (docs/dev/design/basics/03-Testing.md)
- [ ] Docs updated here, or a `docs-debt` issue opened
- [ ] Any decision made is recorded in `docs/dev/`; any divergence from it is under **Design change**
- [ ] No changes to fixtures/generated/ or fixtures/captured/ (or explained above)
```

The **Design change** heading is omitted when there is none — an empty one invites "n/a" on a PR that
did change the design. A PR whose code contradicts `docs/dev/` and says nothing about it is the one case this review gate exists to catch.

## 3. Issues

Work is tracked as issues ([`06-Planning`](06-Planning.md)): issue types, the `Dev process` field and blocked-by relations carry what labels do not. Every unit of agent work has explicit acceptance criteria. Labels:

| Group | Values |
|---|---|
| `area/` | `transport`, `definitions`, `core`, `api`, `client`, `inspector`, `simulator`, `rig`, `ci` |
| `risk/` | `high` (actuates hardware, or touches addressing or transport), `normal` |
| `stage/` | `scout`, `interface`, `tests`, `build`, `docs`, `review` — set by the agents ([`05-Process`](05-Process.md) §1.1) |
| `state` | `needs-spec`, `needs-human` |
| other | `hardware-required` (unused until Tier 3 is enabled), `docs-debt`, `upstream-regression` |

### 3.1. A Feature or Bug may be released to agents only if it states the acceptance criteria testably; 
which packages and roughly which files; the test strategy and tier; and links to the relevant design sections ([`06-Planning`](06-Planning.md) §6). Otherwise it is `needs-spec`.

This gate matters more than any other process rule here. An underspecified issue handed to an agent does not produce a question — it produces confident, plausible, wrong code, and reviewing that costs more than specifying the issue would have.

### 3.2. A `risk/high` issue must name a Tier 2 (simulator) or generated-table verification in its acceptance criteria, not just unit tests. A hardware (Tier 3) verification is not required until a milestone enables it.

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

### 4.1. If CI fails, fix the cause.
Disabling a check, loosening a threshold or editing an expected value to go green is a blocking review comment. The fixture-drift check is required.

### 4.2. Every PR that changes behaviour includes a changeset
CI fails without one, except for `chore` and `docs`. Versions and the changelog are generated, never hand-edited. Pre-1.0 versioning is `0.x`, where `x` bumps for breaking changes, since the wire contract is still being established. Alpha and beta go out under the `next` dist-tag, after the smoothing pass (RD-5).

### 4.3. Commit hygiene.
Never commit generated output without the generator change that produced it. Never commit a `.only`, or a skipped test without an issue link. Never commit secrets, rig IP addresses or SSH keys — `rig.yaml` in the repo uses placeholders, and the real one lives on the test host.

### 4.4. Agent workflows
The workflows that run the agents are in [`05-Process`](05-Process.md) §9.
