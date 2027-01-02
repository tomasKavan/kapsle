# Agent pipeline

How a design becomes merged code when agents do the work. Roles are in [`AGENTS.md`](/AGENTS.md), issues and their hierarchy in [`05-Planning.md`](05-Planning.md), git rules in [`04-Git.md`](04-Git.md), CI in [`07-CI.md`](07-CI.md), tests in [`03-Testing.md`](03-Testing.md).

The maintainer takes part only where §6 says so; the Decider (§8) answers the rest.

## 1. A step

A **step** is a leaf Task ([`05-Planning`](05-Planning.md)): one issue, one branch, one PR. It implements one design document, a few that make no sense apart, or a part of one. A step is ready when [`05-Planning`](05-Planning.md) §5.1 says so; its blockers include every step that delivers a package it imports, with a frozen API (§3). Steps that do not block each other may run in parallel.

### 1.1. Stages

```text
stage       role        output
scout       Tester      coverage matrix (§2); doubts → needs-spec (§5)
interface   Coder       types, stubs that throw NotImplemented, fakes, API report; draft PR opened
tests       Tester      one test per matrix row — all red
build       Coder       substeps planned, one sub-agent each — all green; test files read-only
freeze      Coder       API report final, changeset
docs        Writer      user docs, only if something user-visible changed
review      Controller  approve | reject → stage | ask (§7)
merge       CI          squash-merge once approved and all checks green
```

An approved PR that is behind `main` cannot merge. The Project manager turns its auto-merge off, rebases it and sets `Stage` to `review` again. The approval may survive the push, so only the new review turns auto-merge on. It does one PR at a time. A rebase that conflicts stops the step with `needs-human`.

The current stage is the issue field `Stage` ([`05-Planning`](05-Planning.md) §5.2). Each stage job's last act sets the next value with `node scripts/pm/run.mjs set-stage <issue> <stage>` (the Controller sets an earlier one the same way); `freeze` sets `review` directly when nothing user-visible changed. `merge` is no value: `Stage` stays `review` until the PR merges and the Task closes.

An agent ends its turn only after that last act. Ending the turn ends the job, and nothing wakes the agent: it waits in the foreground for its commands, sub-agents and CI.

The Tester writes tests from the design and the stubs, never from an implementation: tests written from code mirror the code.

A harness declared in a contract suite is part of the test ([`03-Testing`](03-Testing.md) §1.1.7): after `tests` starts, only the Tester changes it.

Docs ship in the PR of the code they describe.

### 1.2. Size

Split a step when its matrix has more than about 60 rows, or when its PR would pass about 1500 changed lines outside tests (04-Git §2.1). The Tester reports it in the `scout` stage: it adds `needs-planning` and clears `Stage`. The Planner makes the step a parent Task with child Tasks ([`05-Planning`](05-Planning.md) §6).

### 1.3. Definition of done

Besides its own Acceptance ([`05-Planning`](05-Planning.md) §6), every step needs:

```text
all gates green ([`07-CI`](07-CI.md) §2)
every matrix row has a green test; a rig row has a written one
API report final
changeset, when behaviour changed
user docs, when something user-visible changed
Controller approved
```

## 2. Coverage matrix

The Tester lists every case, in the `scout` stage, in the Testing sections of the step's design docs (Tier 1 and Tier 2) and the test that will cover it:

```text
13 §7  malformed `path` rejected at construction      → src/config.test.ts
13 §7  reconnect: health() is `reconnecting` throughout → Tier 2, simulator
16 §10 the real `owserver` answers                      → Tier 3, rig: written, not run
```

In a Task with `needs-rig` the Tester writes the rig case too ([`test-rig/02`](../test-rig/02-Library.md) §4). It is type-checked in the PR and runs in the next rig run. Its row counts as covered. When the case is the work of another Feature, the row names that Feature. In any other Task a Tier 3 case is listed as `not required`.

It lives in an issue comment and is copied into the PR body. Test titles start with the section they cover:

```ts
it('[13 §7] a malformed path is rejected at construction', () => { /* … */ })
```

CI checks that every Testing section of the step's docs is cited by a test and that every cited section exists. Cases are not numbered, so "no case dropped" is the Controller's check against the matrix.

## 3. Frozen interface

Every package has a committed API report, `packages/<pkg>/api/<pkg>.api.md`, generated from its public declarations. CI regenerates it with `@microsoft/api-extractor` and fails on a difference. `npm run api:update` writes the reports, `npm run api:check` is the CI check.

The `interface` stage writes it, `freeze` finalizes it. After merge a PR may add entries. Changing or removing one needs a closed Design issue that says so, named in the PR body as `API-Change: #<issue>`; `api-freeze` checks that the issue exists, is a Design issue and is closed. Without one the Coder raises `needs-spec` (§5).

## 4. Limits

An iteration is one fix followed by one run. The Project manager counts the limits. What GitHub records, it reads from there; the rest it keeps in one status comment on the Task.

```text
from GitHub   rejections     the PR's "changes requested" reviews
              CI fix pushes  commits pushed after the first red run of the stage, from `freeze` on
              questions      the Controller's `ask` comments
status        fixes of one test, full suite runs, coverage returns, the clock of the stage
comment        the stage that was started again
```

```markdown
<!-- pm-status -->
Stage: build since 2026-12-21T20:00:00Z
Baseline: rejections 1
Fixes of [33 §7]: 2 of 3
Full suite runs: 4 of 10
Coverage returns: 1 of 2
Ended early: build
```

The Coder reports each fix and each full run with `node scripts/pm/run.mjs count fix <issue> <test>` `count suite <issue>` and, for a return to `tests`, `count coverage <issue>`. At a limit the command exits with code 3 and the Coder stops. `Baseline` is the rejections GitHub already showed at the last restart, so a restart counts from zero. Until `freeze` the PR is red by design, so CI fix pushes are not counted.

```text
build   same test red after 3 fixes → the Coder writes a diagnosis:
            code bug | test contradicts design | design unclear
          "design unclear" → needs-spec (§5), no more fixes
          "test contradicts design" → a fresh Tester re-checks the test
              test wrong → Tester fixes it (counts as 1 fix)
              test right → back to the Coder
          red after 3 more fixes → needs-human
        full suite run 10 times without fewer failures → needs-human
        tests green, only the coverage floor missed → the Coder lists the
            uncovered behaviour and sets `Stage` to tests; the Tester adds
            rows and tests, which are green at once; then build again
            missed again after 2 returns → needs-human
review  2 rejections per PR → needs-human
CI      2 fix pushes after a red PR, from `freeze` on → needs-human
ask     3 questions per PR, in one message, each with a recommended default
```

When a stage job ends and the agent set neither a next stage nor a label that stops the step, the same stage starts once more. The second time in a row the step gets `needs-human`. This does not apply to `review`, whose `Stage` stays after an approval, nor to a run that ended with an error, such as a rate limit: there the clock below decides.

A stage that runs 4 hours without a new stage, a PR or a report gets `needs-human` too (stuck stage). At a limit the step stops and gets `needs-human`; its `Stage` stays and other steps go on. The message always has the same form:

```markdown
**Needs human** — step #42, stage build
**Stuck on:** `[33 §7]` fails the same way after 6 fixes
**Diagnosis:** code bug — the simulator delivers the reply before the retry timer fires
**Options:** A) the retry timer starts before the write · B) the simulator adds a 1 ms delay
**Recommendation:** A — 33 §6 starts timers before the write
```

The Decider (§8) or the maintainer decides and removes `needs-human`. The Project manager then starts the same stage again, resets its counters and removes `for-maintainer`.

## 5. `needs-spec`

The design is unclear or incomplete, and the case cannot be decided by an example solved elsewhere. Before raising it the agent searches the other design docs and the merged code for such an example and cites what it found. If nothing decides the case, the agent:

1. creates a Design issue, a sub-issue of the Task's Feature, `Released for agents`, with the section, the exact doubt and the options;
2. makes the Task blocked by it, clears `Stage` and sets `needs-spec`.

The Design issue is closed by a change of the design: the Decider's (§8) or the maintainer's. The Project manager then removes `needs-spec`; the Task is ready again and starts at `scout`, so the matrix follows the new design.

An agent never settles a design question by itself, and never codes something substantial that the design does not hold.

## 6. Human gates

The Controller's approval and green CI merge a PR. The maintainer is needed only when:

- an issue has `for-maintainer` (§8),
- a Feature or Bug has `needs-human`,
- a Design issue is `Manual`,
- a phase ends: its Phase issue ([`05-Planning`](05-Planning.md) §4) lists the merged PRs, and the maintainer closes it.

PRs of the maintainer are not reviewed by an agent; he merges them himself.

## 7. Review

CI ([`07-CI`](07-CI.md)) runs first. The Controller judges what CI cannot, against the design — not against what the code does.

| | Check |
|---|---|
| i | Rules: [`02-Coding`](02-Coding.md), [`04-Git`](04-Git.md), `AGENTS.md`; PR body complete |
| ii | Reuse: nothing rebuilt that a package already offers; shared code is in a component or library |
| iii | Dependencies: few, well known, widely used, maintained, permissive license; each new one justified in the PR body |
| iv | Design: obeyed and complete; no case dropped from the matrix; no design question settled by the code (§5) |
| v | Compatibility: frozen APIs untouched; naming holds; DAG respected |
| vi | User docs: understandable, brief, as the user-docs rules say; commands run |
| vii | Tests: none weakened, skipped, or mocking our own code; no wall-clock sleeps; Tier 1 under 2 minutes |
| viii | Scope: only the step's packages; no unrelated change |
| ix | Boundaries: input validated where it enters; errors as 02 §2; no secrets; `risk/high` paths read twice |
| x | Docs rules: brief, no history, JSDoc on exports |
| xi | Acceptance: every criterion of the Task has evidence in the PR body; the Definition of done (§1.3) holds |

The decision is one of: `approve`; `reject` naming the stage to return to and the reasons; `ask` (at most 3 questions, §4). A `reject` sets `Stage` to the named stage; an `ask` adds `needs-human`; an `approve` lets CI merge.

## 8. Decider

### 8.1. What it takes

```text
decidable(i) = i open && released(i) && no for-maintainer
            && (    i.type == Design && every i.blockedBy is closed as completed
                 || i.type == Task with needs-human )
```

The Project manager adds `deciding` and starts the Decider, on one issue at a time: the one that blocks the most open issues, then the lowest number. A `deciding` label older than 4 hours is replaced by `for-maintainer`.

### 8.2. A Task with `needs-human`

The Decider reads the report (§4), the PR and the run logs, comments, and acts on one verdict:

| Verdict | When | Then |
|---|---|---|
| `retry` | the cause is outside the Task: timeout, turn limit, rate limit, runner | remove `needs-human` |
| `answer` | the design or a solved example decides it | the comment holds the decision; remove `needs-human` |
| `spec` | design gap | §5: Design issue, blocked-by, clear `Stage`, add `needs-spec`, then remove `needs-human` |
| `human` | §8.3 | add `for-maintainer` |

A Task gets one `retry` or `answer`: removing `needs-human` resets the counters (§4). When it stops again, the only verdict is `human`.

The Decider comments first, then applies the verdict with the command, never by hand:

```bash
node scripts/pm/run.mjs mode                                          # advise | decide
node scripts/pm/run.mjs verdict <issue> retry|answer|spec|human       # sets the labels
```

Exit code 3: refused, nothing changed. In `advise` every verdict ends as `for-maintainer`. A run that leaves no verdict and no reviewed PR goes to the maintainer.

```markdown
**[Decider]** answer
Stuck on: `[33 §7]` red after 6 fixes
Decision: A — the retry timer starts before the write, as 33 §6 says
```

### 8.3. Left to the maintainer

```text
new concept, package or dependency
changing or removing a frozen API (§3) or the wire format
a change of a Feature's goal or acceptance
security: who may do what, secrets
how hardware is actuated
no clear winner between the options
needs access agents lack: workflow files, secrets, repository settings, hardware
a change of basics/ or AGENTS.md
```

The Decider never lowers a limit or a gate, or changes a test to make it pass. The hand-over mentions the maintainer and has the form of §4, with options and a recommendation.

### 8.4. A Design issue

```text
Decider      branch design/<n>-<slug>, PR under docs/dev/design/** with `Closes #<n>`
Controller   approve | reject
CI           squash-merge once approved and all checks green
```

The PR body follows 04-Git §2.2; `What` lists each decision:

```markdown
**Q:** who binds a link socket?  **Chose:** main, over the driver — 02 §7 gives main the link's lifetime
```

A Design issue the Decider cannot decide: `verdict <issue> human`. No second design starts while a design PR is open. After a rebase, `deciding` starts the Controller alone.

The Controller checks: the issue's question is answered; no contradiction with other docs; no more than the question needs; nothing from §8.3; docs rules of §7 `x`. After a reject the Decider works on it again; 2 rejections add `for-maintainer`. An approved design PR behind `main` is rebased the same way (§1.1) and reviewed again.

### 8.5. Trial mode

`DECIDER_MODE` is `advise` or `decide`; unset is `advise`. In `advise` the Decider only comments what it would do and adds `for-maintainer`. The maintainer switches to `decide` after 5 cases he agrees with.
