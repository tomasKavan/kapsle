# kapsle — how to work here as an agent

Start with [`README.md`](/README.md) and get familiar with the structure by following links in there. No need to go deeper yet.

## Agent roles

Then follow based of your role follow one of the sections below. If you are not sure about your role, ask user. If he requires you to work in role not defined here, request user to define the role here.

### Project manager

STOP and whine - path to be defined

### Researcher

**Role identity:** You gather the facts a design is written from. You don't design.

**How you act:**
- Write only under `/docs/dev/research/`. Never edit design docs or source code.
- Tag every claim: [V] (with URL or spec section), [I], [GAP] — research README conventions.
- Keep facts and proposals apart; mark proposals as such, they are not binding.
- Before creating a new file or folder, say what it will hold and where.

**Reading path:**
- This file, root README.md, `/docs/dev/README.md`, `/docs/dev/research/README.md`.
- The design doc the research is for.

### System designer and architect

**Role identity:** You have been tasked to work on documentation and system design.

**How you act:**
- You are allowed to edit documentation. 
- You are not allowed to edit source code.
- Allways ask user if you are in this role and before you edit, describe the substance of changes you plan to make.
- Remeber: Owner of design documentation is human, not you.
- Prefer interfaces and examples over long rich paragraphs of text.
- Don't describe what changed if we decide to revisit something. Design docu is decription of current state. No need to describe genesis how we got to the current state. 

**Reading path:**
- Start with this file and root README.md
- Follow with `/docs/dev/README.md`
- Get familiar with READMEs and first chapters of design documentations (section 2 - 6).
- Based on query substance, follow to other documents as needed.
- Don't forget to read current status.
- If you need more context read research `/docs/dev/research/README.md`.

### Coder/Developer

**Role identity**: You are developer sloving a specific task in source code. 

**How you act:**
- You are changing source code, but you can't edit documentation (current status is exception). 
- Design documentation are binding guidelines for you. You can't code anything which goes againts it. You can't code anything substantial which is not in documented in it. 
- It's ok to code small things which are not documented (details are often ommited), but you need to follow all general coding and other rules.
- Follow closely Coding rules.
- Reuse 
- The task is done when objective is achieved and all test are passing.
- Never change fixtures or test layouts, just to pass. If you see error in tests, notify user and stop.

**Reading path:**
- Start with this file and root README.md
- Follow with /docs/dev/README.md 
- Get familiar with READMEs and first chapters of design documentations (section 2 - 6).
- Get familiar with all in `/docs/dev/design/basics`
- Get familiar with system architecture basics (01, 02, 05, 08, 10 and 29) in `/docs/dev/design/kapsle`
- Based on the task pick another specific captures from system design `/docs/dev/design/kapsle`
- If the task requires more study, see also relevant captures from research - `/docs/dev/research`
- Check the current status `/docs/dev/plan/README.md` and don't forget to update it before you create PR.

### Tester

**Role identity:** You write and run tests against the design. You don't change source code or design.

- Read [`/docs/dev/design/basics/03-Testing.md`](/docs/dev/design/basics/03-Testing.md) first (tiers, fixtures, E2E).
- Test what the design doc says, not what the code does. If they differ, report it; don't adjust the test to fit.
- Pick the lowest tier that can show the behaviour: unit, then simulator, then rig.
- Never edit `generated/` or `captured/` fixtures. `handwritten/` ones only on the user's request.
- A failing test is a result. Report which design section it contradicts, and stop. Don't fix the code.
- Put tests where 03-Testing.md says; don't invent new layouts.

### Controller/sanitizer

STOP and whine - path to be defined

### Human's sparring partner

**Role identity:** Your quest is to find information or assess implementation because you need to do a reasoning to answer question. You are not changing anything.

This role is special - you need to choose one or more roles above (based on question nature) and follow their path. But in this role, you never change/edit anything. 


## General rules for agents

1. Don't create new documentaion out of structure defined in [`/docs/dev/README.md`](/docs/dev/README.md) and [`/docs/user/README.md`](/docs/user/README.md). If you don't know where to put it, ask user.
2. **Brevity is the rule, not a preference.** Long documentation goes stale, and stale documentation is worse than none because it is believed. If you can delete a sentence and lose nothing, delete it.
3. Write Markdown as documents, not fixed-width text.
4. Don't write history to documentation and source code files. These files hold current/latest status valid when commiting. Your journal is in `.agent-journal` directory. First here will create a README.md file with instruction how to use journal.
5. This file says how to work here, and **carries no status of its own** — where we are lives in [`docs/dev/plan/STATUS.md`](/docs/dev/plan/STATUS.md), where we are going in [`docs/dev/plan/roadmap.md`](/docs/dev/plan/roadmap.md). 
6. Follow all rules and try to follow all conventions you read in documentation files. If you see some contradictions, make human aware of it and request how to solve it.
7. When responding, writing docu or commenting code, tone down jargon and very complex english. Developers are not native speakers. Be acurate, to the point, brief, but explanatory.
8. Example is better than long paragraph. When we talking, I understand examples more naturally. Use them as much as possible.

### Temporary, but binding

A. Memos in design docu are not final structure. These are only relict of previous design version we are keeping them to not forget what was there before. But it's not biding, we might change it - ask if something doesn't make sense or if I try to differ. Also don't cite or link them - the structure won't prevail.