# kapsle for developers

A Node.js/TypeScript PLC runtime for Unipi hardware — drivers, own APIs, home automation, rules and UIs.

The design aims at high extendability by plugins in various parts of the system, and at high stability by decoupling device drivers from API modules.

One of the goals is to have rich web based tool to inspect, debug and control Unipi device. Allow easy access to logs, history and system configuration over web brings FOSS tooling on Unipi closer to less CLI cappable users.

## 1. Agentic support

This is project of Unipi fan and enthusiastic - tomasKavan. To achieve the broad scope of this project, a heavily utilization of agentic support is in order. While most of the design, structer and pattern is man-made, research and coding is executed mainly by agents. 

All PRs to main are carefully reviewed and tested by unit and simulator tests. Every release is also tested on real hardware - see [`/docs/dev/design/test-rig`](/docs/dev/design/test-rig/README.md).

Agents are also involved in testing CI/CD and issues intake. Boundaries for each agentic role is set and maintained in [`/AGENTS.md`](/AGENTS.md) and referenced files. 

## 2. Working with this package and repo/git

Users install the Debian packages or the npm package `kapsle` - see [User docu](/docs/user/README.md). Developers need to clone this repository. The TS client of the [WS API](/docs/dev/design/kapsle/33-WS-API.md) is published too. How a release is made: [`design/basics/08-Release.md`](design/basics/08-Release.md).

```bash
npm install
npm run build     # tsc -b across all packages, in reference order
npm run lint      # eslint, type-checked config
npm run layering  # dependency-cruiser: the package DAG. Needs a build first
npm test          # vitest, tiers 1 and 2 only
```

Before you start, read [`design/basic`](./design/basics/README.md) and where it's leads you to. Get familiar with the repo structure, package structure and with the build, debug and testing process.

The docu describes best practices to use [git](./design/basics/04-Git.md) - branching, commiting and creating PRs. Please follow it.

Official relases are tagged and build from `main` and released by maintainer only.

### 2.1. Plan and current status

Where the current status lives (GitHub issues), what the milestones are and how work is planned: [`design/basics/05-Planning`](design/basics/05-Planning.md) §9. Because of agentic coding, it's important to break milestones into as small chunks as possible.

## 3. Architecture, coding basics and rules

Because of agentic coding, the [design documentation](./design/kapsle/README.md) for each step must be completed and approved before coding. But agents can do gradual increments. The minimal coding step should be 1 design document (more if one doesn't make sense alone). Design documentation must be accurate - if you need divert, open an issue and discuss it. If you want to write new, please do the same.

Design documentation is structured and each part has written list of prerequisities. This allows you to get familiar with only the right subset to solve the task.

All general rules, best practise, patterns and anti-patterns are collected in [`design/basics/02-Coding.md`](design/basics/02-Coding.md). These instructions are binding.

Testing is important part of the process and extensively described in [`design/basics/03-Testing.md`](design/basics/03-Testing.md). Some tools used in testing are independed packages - [`design/simulator`](design/simulator/README.md) and [`design/test-rig`](design/test-rig/README.md).

## 4. Documentation 

### 4.1. Documentation layout

1. **GitHub issues** — status of work: milestones, Features, Design issues, Tasks. Not a folder; see [`design/basics/05-Planning`](./design/basics/05-Planning.md).
2. **[`design/basic`](./design/basics/README.md)** — How to work with repository and package, coding rules and principles.
3. **[`design/kapsle`](./design/kapsle/README.md)** — The actual architecture and design of the app/daemon.
4. **[`design/simulator`](./design/simulator/README.md)** — Helper to simulate Unipi hardware for testing purposes. TCP and RTU modbus mocks.
5. **[`design/test-rig`](./design/test-rig/README.md)** — The hardware rig: wiring, library, runs.
6. **`design/tooling`** — Other tooling and misc. Does not exist until it is needed.
7. **[`research/`](research/README.md)** — the input `design/kapsle` was written from. Collection of findings. Reference and context, **not design guidelines**.
8. **[`modbus-reg-map/`](modbus-reg-map/README.md)** — official Unipi register maps. Ground truth, read-only, no prose.
9. **[`design/libs`](./design/libs/README.md)** — Protocol libraries drivers use, each in its own repository (`wolf-ism8`, …). Designed here before the repository exists.

All documents in `/docs` and subfolders are numbered (except for READMEs). Double digit folowed by hypen and name. In documents all section are numbered and nested section uses nested numbering. 

Referencing symbol is `A.BB.C(.D)*`; where `A` is directory number from numbered list above, `BB` is document number, `C` is main section number and `D` is nested section number. *Note: README.md files aren't numbered. Use `RD` instead of file number in `BB`.* 

Directories numbers are reserved forever. Always add to the end. If directory is removed, don't fill gaps If inserting, use low letter - like 1a inserted between 1 and 2.

Sections are numbered at headings. Always use correct nesting of heading. Eg:

```
# Document name
## 1. Section 1
### 1.1. Subsection 1.1
## 2. Section 2
```

- **Inserting** section/subsection - use low-case letter instead of number. Eg. 1a to insert between 1 and 2. 
- **Moving** section/subsection - keep the old number.
- **Removing** section/subsection - keep the number in the list, but put "REMOVED" in the title and delete content.

### 4.4. Style

#### What to document - why, never what

**Document the non-obvious *why*, never the *what*.** The what is in the code and the types.

Do not write:

> `getRegister(count, index)` — gets `count` registers starting at `index`.

Do write:

> Reads from the cache snapshot, not the bus. Returns `null` if the block has never been read —
> "no value yet" and "value 0" are different, and clients depend on the distinction.

#### JSDoc on every exported symbol

One summary line, plus `@param`/`@returns` only where the name isn't self-explanatory. Not required on internal functions; an internal function that needs explanation to be understood should be renamed or split.

#### Marketing tone

This is an industrial control library; the audience wants precision. Marketing or relaxed tone of documentation is undesired.
