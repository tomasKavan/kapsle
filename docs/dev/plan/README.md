# The plan

Because this section is used and edited also by Agents, it's written more explanatory with explicit rules.

*What do we do next?* From M4 on the answer is in **GitHub issues**, not in files. Neither [`research`](/docs/dev/research/README.md) nor [`design`](/docs/dev/README.md) is a plan.

## Where things are

| Question | Where |
|---|---|
| Where are we? | GitHub: the milestone's open Features and Tasks |
| Where are we going? | [`roadmap.md`](roadmap.md): the milestone sequence |
| What did a change do? | the Task its PR closed, and the report comments on it |
| How is work planned and run? | [`basics/06-Planning`](/docs/dev/design/basics/06-Planning.md), [`basics/05-Process`](/docs/dev/design/basics/05-Process.md) |

```bash
gh issue list -S 'milestone:M4 type:Feature is:open'     # what is left
gh issue list -S 'milestone:M4 type:Task label:needs-human'   # what waits for the maintainer
gh issue view 42 --comments                               # status comment and stage reports of one Task
```

## Files

- **`roadmap.md`** - The milestone sequence: `M`, one line of intent each, with its state. Milestones are added only when the work before them is understood.
- `milestones/M-*.md` - The task list of a milestone planned before M4 (M3, M5). From M4 on a milestone is a GitHub milestone with a general description; its tasks are issues.
- `STATUS.md` - **Temporary.** Only what is not yet in an issue. Move an item to its issue and delete it here. The file is deleted when M3.21 is done.

## Rules

### **Progress is recorded in the issue, never in a file.**
A PR closes its Task; the Task's comments say what happened. A PR that finishes work and leaves its issue open is incomplete.

### **A task is done when its acceptance criteria are demonstrable**
Not when the code exists. Demonstrable means a test, a command someone can run, or a captured artefact.

### **Diverent reality from the plan.**
When reality diverges from the plan, say so on the issue in the PR that diverges. A Feature's body is the maintainer's contract: agents comment, the maintainer edits. A one-line note saying why is enough.

### **Agents do not invent milestones.** 
Milestones are `M`, numbered in `roadmap.md`, and only humans add one. If work doesn't fit the current milestone, open an issue proposing it and continue with what does fit. Mid-task scope creep is expensive to unwind. The roadmap does not run ahead of what is understood: it ends at the last milestone whose shape is actually known, and grows from there.

### **Milestone files stay under one page.** 
If a milestone file needs more than 1 page, it is probably two milestones.

## Task format in milestone files

Brief. The design docu holds the detail; this holds the shape. Tasks are numbered `M<milestone>.<n>`. Eg: (not real task)

```markdown
### M9.3 — Generated address tables            `#17` `area/definitions` `risk/high`
Generate `(model, section, kind, channel) → (register, bitOffset, coil)` for every model in `docs/modbus-reg-map/`, including discontinued Neurons.
**Done when:** tables committed under `fixtures/generated/`; the generator is re-run in CI and diffs fail; uniqueness property test passes for all 83 model×section combinations.
**Refs:** dev/07 §3, research/06 §3, research/10 §4
```

A task cites the dev doc it implements. A task with no dev doc to cite is a sign the design is missing, not that the doc is unnecessary. The issue formats of M4 and later are in `basics/06-Planning` §6.
