# Planning with issues

From M4 on, the plan and its progress live in GitHub issues; git holds design and code. Roles are in [`AGENTS.md`](/AGENTS.md), the pipeline of one step in [`06-Pipeline.md`](06-Pipeline.md), branches and PRs in [`04-Git.md`](04-Git.md).

Nothing here depends on a GitHub Project: the Actions token cannot write to a user-owned Project. State lives in issue types, fields, labels and relationships. A Project board may show them; no agent reads it.

## 1. Issue types

| Type | What | Created by | Branch and PR | Closed when |
|---|---|---|---|---|
| Phase | A run of Features that ends in something you can look at (§4) | maintainer | none | all its Features are closed and the maintainer has looked |
| Feature | A larger set of functionality, one step of the milestone | maintainer | none | all its sub-issues are closed (§3) |
| Design | The design of one Feature, in `docs/dev/design/`. Every Feature has at least one. Written by the maintainer, or by the Decider when released (06-Pipeline §8) | maintainer; an agent for `needs-spec` (06-Pipeline §5) | `design/<n>-<slug>`, PR under `docs/dev/design/**` | the design is merged — or at once, when it already exists |
| Task | A development step. Usually fully agentic | Planner, or the maintainer | leaf: `<type>/<n>-<slug>`, one PR | leaf: PR merged · parent: all children closed |
| Bug | A malfunction. No milestone | anyone | none | all its Tasks are closed |

A Design issue is never skipped. When the design already exists, the maintainer creates the issue and closes it at once. The closing comment names the result:

```markdown
Design is in docs/dev/design/kapsle/06-Values.md §2–§6, merged in #118.
```

## 2. Hierarchy

```text
Milestone M4                               general description only
└ Phase    Core
   └ Feature  Values and schemas
      ├ Design  Values and schemas           closed, with the link to the result
      ├ Task    Values: codecs               leaf = one PR
      └ Task    Schemas                      too big → the Planner splits it
         ├ Task   Schemas: annotations       leaf
         └ Task   Schemas: refs              leaf

Bug  Stale frame after reconnect             no milestone
├ Design  (only if the design changes)
└ Task    Regression test and fix
```

- At most two Task levels. Only a **leaf** has a branch and a PR; a parent is a container.
- The maintainer sets the milestone on Phases, Features and Designs. Whoever creates a Task copies it. A milestone is done when it has no open issue.

## 3. Branches, merging, closing

- Every PR targets `main`: one PR per leaf Task, squash, body ends with `Closes #<task>`.
- No feature branches, no stacked PRs. A Task that depends on another branches from `main` after the other one merged.
- **Closed means done.** A leaf is closed by its PR's merge, never earlier. A container is closed by the Project manager when its last child is closed and it has no `needs-planning`; a Phase only by the maintainer.
- Close reasons: `completed` is done; `not planned` is dropped. When a blocker is dropped, the Tasks it blocked get `needs-human`.
- Merged work that turns out wrong is a new Bug, never a reopened issue.
- A Feature half done on `main` is harmless: nothing is released from `main` without a changeset (04-Git §3).

## 4. Blocking and phases

```text
blocked by   points at a leaf Task or a Design, as narrow as possible
resolved     when the blocker is closed as completed — that is, merged
effective    effectiveBlockers(t) = t.blockedBy ∪ effectiveBlockers(t.parent)
```

- A Task is blocked by every step that delivers a package it imports, and by the Designs of its Feature that exist when it is planned. A Design raised later (`needs-spec`) blocks only the Task that raised it.
- A Feature blocked by a Feature waits for the whole blocker, because it is planned from the finished API reports.
- Whoever creates an issue sets its relations. GitHub shows the issue as Blocked; `is:blocked` finds them.

A **phase** is a Phase issue: a run of Features that ends in something you can start and look at, for example "the daemon boots and a client reads a value over WS". The Features are its sub-issues; its progress bar is the phase's progress. The next Phase is `blocked by` this one, and through `effectiveBlockers` every Feature below it waits. When the last Feature of a phase closes, the Project manager lists the merged PRs in the Phase issue; the maintainer closes it after looking at the result (06-Pipeline §6).

## 5. Fields and labels

### 5.1. `Dev process`

An issue field on Feature, Task, Bug and Design, with the values `Manual` and `Released for agents`. Empty means `Manual`. The Project manager and the Planner never touch an issue that is not released.

- The maintainer sets `Released for agents` on a Feature or Bug. That is the one gate.
- An agent creates a Design issue for `needs-spec` with `Released for agents`. A Design issue the maintainer creates stays `Manual` until he releases it.
- The Planner creates every Task with `Released for agents`. A Task the maintainer writes himself stays `Manual` until he releases it.
- Setting a Feature, Bug or parent Task back to `Manual` stops everything below it.

```text
released(t) = every issue on the chain t … F(t) is Released
              where F(t) is the Feature or Bug above t

ready(t) = t.type == Task && t.open && t.isLeaf && released(t)
        && t.Stage == empty && no needs-human | needs-spec
        && neither t nor F(t) has needs-planning
        && every effectiveBlockers(t) is closed as completed
```

### 5.2. `Stage`

A single-select field on Task: `scout`, `interface`, `tests`, `build`, `freeze`, `docs`, `review` ([`06-Pipeline`](06-Pipeline.md) §1.1). Empty means not started. The Project manager sets the first value, each stage job the next, the Controller sets an earlier one on a reject; an agent that raises `needs-spec` clears it.

### 5.3. Labels

Labels carry what types, fields and relations do not.

| Group | Values |
|---|---|
| `area/` | a workspace package name (`modbus-kit`, `driver-kit`, `api-ws`, …), `ci`, `docs` |
| `risk/` | `high` (actuates hardware, or touches addressing or transport), `normal` |
| `state` | `needs-spec`, `needs-human`, `needs-planning`, `for-maintainer` |
| `deciding` | set by the Project manager when it starts the Decider on the issue; the Decider removes it as its last act |
| `needs-rig` | the change must be seen on hardware. Set by the Planner or the maintainer, kept after the Task closes, removed by a green rig run ([`test-rig/03`](../test-rig/03-Runs.md) §5). Blocks nothing |
| `rig` | a Bug found by a rig run |
| `planning` | set by the Project manager when it starts the Planner on the issue; the Planner removes it as its last act |
| other | `upstream-regression` |

`needs-human` waits for the Decider ([`06-Pipeline`](06-Pipeline.md) §8), `for-maintainer` for the maintainer, `needs-spec` for its Design issue ([`06-Pipeline`](06-Pipeline.md) §5), `needs-planning` for the Planner (§6). They are independent of `Stage`. On a Feature or Bug, `needs-human` waits for the maintainer.

### 5.4. Releasing a Feature or Bug

A Feature or Bug may be released to agents only if it states the acceptance criteria testably, the packages and roughly the files, the test strategy and tier, and links to the relevant design sections (§6). Otherwise it is `needs-human`.

This gate matters more than any other rule here. An underspecified issue handed to an agent does not produce a question — it produces confident, plausible, wrong code, and reviewing that costs more than specifying the issue would have.

### 5.5. `risk/high`

A `risk/high` issue must name a Tier 2 (simulator) verification in its acceptance criteria, not just unit tests. When it touches hardware access it also gets `needs-rig`; the hardware (Tier 3) run comes later and is not a condition of the merge.

Exceptions:
- `driver-onewire` and `driver-dali` need Tier 1 only until their simulators exist (#42).
- `hw-definitions` needs Tier 1 only: the addresses it computes are verified on the simulator with `modbus-kit`.

## 6. Who does what

```text
maintainer   Phase, Feature, Design, sometimes Tasks · releases the Feature · closes a Phase · reads escalations
PM           Project manager: a script, no model. Readiness, first `Stage`, status comments,
             limit counters, closing containers except a Phase, phase lists; starts the Planner
             and the Decider
Decider      agent: writes released Designs, answers `needs-human` (06-Pipeline §8)
Planner      agent: plans a Feature into Tasks, splits a Task, triages a Bug
Analyst      agent: explains a red rig run in a Bug (test-rig/03 §6)
Tester, Coder, Writer, Controller    work one leaf Task (06-Pipeline §1.1)
```

**Feature.** The body is the contract; only the maintainer edits it.

```markdown
## Goal
## Design
docs and sections it implements
## Packages
## Acceptance
- [ ] testable criteria, with the tier
## Out of scope
```

A Feature without these headings is `needs-human`.

**Planning.** The label `needs-planning` on a Feature, Bug or Task is the only thing that starts the Planner.

```text
startPlanner(i) = i.open && needs-planning && no planning | needs-human
                  && released(i) && every effectiveBlockers(i) is closed as completed
                  && every Design sub-issue of i is closed as completed
                  && (i is not a Feature || i has a Design sub-issue)
```

| Who sets `needs-planning` | When |
|---|---|
| maintainer | a new Feature or Bug. The issue template sets it on a Feature; whoever creates one through the API adds it |
| Tester | a Task is too big; it also clears `Stage` (06-Pipeline §1.2) |
| any agent | it finds work that no Task covers, also from a design change; on the Feature, with a comment that says what is missing |

The Project manager sets `planning` first, so the Planner is not started twice. The Planner adds only the Tasks that no Task, open or closed, covers. It creates them `Released for agents`, with their blocked-by relations and the milestone copied from the parent. On a Feature it posts the plan as one comment: the new Tasks in order, one line each, and for each criterion of the Feature's Acceptance the Task that covers it. When the plan is complete and no report on the issue is left unhandled, it removes `needs-planning`, then `planning`. When it waits for a Design it removes only `planning`.

While a Feature or Bug has `needs-planning`, none of its Tasks starts; stages already running go on. So a Task never starts before the Planner has set its new blockers.

The maintainer who writes the whole plan himself does not set the label. To keep a Feature open, keep an open Manual Task under it.

**Splitting.** The Planner turns a Task with `needs-planning` into a parent with child Tasks (`Released for agents`, same milestone), within two levels.

A Task body, written by the Planner or the maintainer:

```markdown
Parent: #12 · Design: 06-values §2–§4
Scope: packages/module-sdk
Tier: 1 · Blocked by: #31
Acceptance:
- an unknown `$ref` is rejected with `E_REF` — test `[06-values §3]`
- the sample of 06-values §2 round-trips through `Schema.parse`
```

The Definition of done ([`06-Pipeline`](06-Pipeline.md) §1.3) applies to every Task; Acceptance lists only what is specific to this one.

**Bug.** The Planner creates the Tasks of a released Bug labelled `needs-planning`, the first one the regression test. If the design must change, it creates a Design sub-issue for the maintainer and waits. A bug without a reproduction is `needs-human`.

A Bug labelled `rig` comes from a rig run, with an analysis and a recommendation. Its failed rig test is the reproduction. It waits for the maintainer like any other Bug. Its Tasks get `needs-rig`, and a simulator or unit test too when one can show the fault.

## 7. State of a Task

```text
open  not released                    the maintainer's backlog
open  released, blocked               waiting
open  needs-planning                  waiting for the Planner (§6)
open  released, no stage              ready; the Project manager starts it
open  Stage = scout … review         in progress, one stage at a time
open  needs-human                     stuck, waiting for the Decider
open  for-maintainer                  stuck, waiting for the maintainer
open  needs-spec                      waiting for its Design issue
closed completed                      merged
closed not planned                    dropped; blocked Tasks get needs-human
```

The stages and limits are in 06-Pipeline §1.1 and §4; the stage is the issue field `Stage`. One status comment on the Task, kept by the Project manager, holds the counters GitHub does not record and the clock of the stage. Where the work stands is read from issues, not from a file (§9).

## 8. Reports

Agents keep no journal in git. Each stage ends with one comment on the Task, at most 8 lines, for a human reader; the commit messages say why a change was made.

```markdown
**[Coder · build]** green after 2 fixes
Did: … · Decided: … · Open: … · Next: freeze
```

Escalations use the form of 06-Pipeline §4.

## 9. Numbers, milestones, where things are

**Numbers.** An issue number is the only id of a unit of work; docs cite `#42`. The ids of the former plan (`M3.15`…) live only as a footnote, `Old plan id`, in the issues converted from it.

**Milestones** are GitHub milestones with a general description. A milestone is added only when the work before it is understood, and only by the maintainer. Agents who find work that fits no milestone open an issue proposing it and go on.

**Where things are:**

| Question | Where |
|---|---|
| Where are we? | the milestone's open Features and Tasks |
| What did a change do? | the Task its PR closed, and the report comments on it |
| How is work planned and run? | this document, [`06-Pipeline`](06-Pipeline.md) |

```bash
gh issue list -S 'milestone:"M4 Core Implementation" type:Feature is:open'   # what is left
gh issue list -S 'label:for-maintainer is:open'                             # what waits for the maintainer
gh issue view 42 --comments                                                 # status comment and reports of a Task
```

**Rules.**
- Progress is recorded in the issue, never in a file. A PR that finishes work and leaves its issue open is incomplete.
- A Task is done when its acceptance criteria are demonstrable — a test, a command someone can run, or a captured artefact — not when the code exists.
- When reality diverges from the plan, say so on the issue in the PR that diverges. A Feature's body is the maintainer's contract: agents comment, the maintainer edits.
