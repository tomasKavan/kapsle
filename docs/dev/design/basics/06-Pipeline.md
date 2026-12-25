# Agent pipeline

How a design becomes merged code when agents do the work. Roles are in [`AGENTS.md`](/AGENTS.md), issues and their hierarchy in [`05-Planning.md`](05-Planning.md), git rules in [`04-Git.md`](04-Git.md), CI in [`07-CI.md`](07-CI.md), tests in [`03-Testing.md`](03-Testing.md).

The maintainer takes part only where §6 says so.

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

An approved PR that is behind `main` cannot merge. The Project manager rebases it and sets `Stage` to `review` again, since the push dismisses the approval. It does one PR at a time. A rebase that conflicts stops the step with `needs-human`.

The current stage is the issue field `Stage` ([`05-Planning`](05-Planning.md) §5.2). Each stage job's last act sets the next value with `node scripts/pm/run.mjs set-stage <issue> <stage>` (the Controller sets an earlier one the same way); `freeze` sets `review` directly when nothing user-visible changed. `merge` is no value: `Stage` stays `review` until the PR merges and the Task closes.

The Tester writes tests from the design and the stubs, never from an implementation: tests written from code mirror the code.

A harness declared in a contract suite is part of the test ([`03-Testing`](03-Testing.md) §1.1.7): after `tests` starts, only the Tester changes it.

Docs ship in the PR of the code they describe.

### 1.2. Size

Split a step when its matrix has more than about 60 rows, or when its PR would pass about 1500 changed lines outside tests (04-Git §2.1). The Tester reports it in the `scout` stage: it adds `needs-split` and clears `Stage`. The Planner makes the step a parent Task with child Tasks ([`05-Planning`](05-Planning.md) §6).

### 1.3. Definition of done

Besides its own Acceptance ([`05-Planning`](05-Planning.md) §6), every step needs:

```text
all gates green ([`07-CI`](07-CI.md) §2)
every matrix row has a green test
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
13 §7  <a Tier 3 case>                                  → not required now
```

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
comment
```

```markdown
<!-- pm-status -->
Stage: build since 2026-12-21T20:00:00Z
Baseline: rejections 1
Fixes of [33 §7]: 2 of 3
Full suite runs: 4 of 10
Coverage returns: 1 of 2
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

A stage that runs 4 hours without a new stage, a PR or a report gets `needs-human` too (stuck stage). At a limit the step stops and gets `needs-human`; its `Stage` stays and other steps go on. The message always has the same form:

```markdown
**Needs human** — step #42, stage build
**Stuck on:** `[33 §7]` fails the same way after 6 fixes
**Diagnosis:** code bug — the simulator delivers the reply before the retry timer fires
**Options:** A) the retry timer starts before the write · B) the simulator adds a 1 ms delay
**Recommendation:** A — 33 §6 starts timers before the write
```

The maintainer decides and removes `needs-human`. The Project manager then starts the same stage again and resets its counters.

## 5. `needs-spec`

The design is unclear or incomplete, and the case cannot be decided by an example solved elsewhere. Before raising it the agent searches the other design docs and the merged code for such an example and cites what it found. If nothing decides the case, the agent:

1. creates a Design issue, a sub-issue of the Task's Feature and assigned to the maintainer, with the section, the exact doubt and the options;
2. makes the Task blocked by it, clears `Stage` and sets `needs-spec`.

The maintainer closes the Design issue by editing the design. The Project manager then removes `needs-spec`; the Task is ready again and starts at `scout`, so the matrix follows the new design.

An agent never settles a design question by itself, and never codes something substantial that the design does not hold.

## 6. Human gates

The Controller's approval and green CI merge a PR. The maintainer is needed only when:

- a step has `needs-human` (§4),
- a Design issue is open: `needs-spec` (§5) or the design of a Feature,
- a phase ends: its Phase issue ([`05-Planning`](05-Planning.md) §4) lists the merged PRs, and the maintainer closes it.

PRs of the maintainer (Design issues, Manual Tasks) are not reviewed by an agent; he merges them himself.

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
