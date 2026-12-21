# M3 — Design

Design the core of the system before core implementation ([M4](../roadmap.md)) starts. The rest of the design is [M5](M5-design.md). Tasks run in the order listed.

**A design task is done when:** the document has no memo banner; it has no **Open:** item, or each one is deferred with a reason and the task that closes it; documents citing it are updated.

## Document map

Numbering in `design/kapsle/`, M5's docs included: no letters, no gaps. Renumbered in M3.14; the old numbers stay in the journal and in research citations.

| Doc | Content | Old |
|---|---|---|
| 01 | System architecture | 01 |
| 02 | Main and configuration | 02 |
| 03 | Main driver and bootstrap | 02a |
| 04 | Plugins — general rules | 02b |
| 05 | Internal messaging | 03 |
| 06 | Values and schemas | 03a |
| 07 | Common services | 04 |
| 08 | Drivers | 05 |
| 09 | Driver-kit | 05a |
| 10 | KV-store driver | 06 |
| 11 | Modbus driver | 07 |
| 12 | Hw-modbus-kit | 07a |
| 13 | Line-kit | 07b |
| 14 | Onboard driver | 08 |
| 15 | Modbus I/O driver | 09 |
| 16 | 1-Wire driver | 10 |
| 17 | System driver | 11 |
| 18 | DALI driver | 12 |
| 19 | Home driver | 12a |
| 20 | Home rules | 12b |
| 21 | Home main devices | 12c |
| 22 | Almanac driver | 12d |
| 23 | 2N access driver | 12e (planned, M5.1) |
| 24 | ISM8i driver | 12f |
| 25 | MIM-B19N driver | 12g |
| 26 | Central heating driver | 12h |
| 27 | Rainwater driver | 12i |
| 28 | AirGENIO driver | 12j |
| 29 | APIs — common to all, API plugins | 13 |
| 30 | Auth and ACL framework | 13a |
| 31 | Shell app (mobile/desktop) | 13b (planned, M5.2) |
| 32 | Localization — the `l10n` WS extension | 13c |
| 33 | WS API | 15 |
| 34 | Inspector UI | 16 |
| 35 | Home API | 18 |
| 36 | Home UI | 19 (planned, M5.5) |
| 37 | Matter bridge API | 16a |

## Tasks

### M3.1 — Scope: retire compat API, revise goals and non-goals, fix broken paths   `area/scope`
Drop EVOK API compatibility and the config migration tool. Rewrite goals and non-goals: kapsle is a PLC runtime with its own APIs, home automation, rules and UIs. Fix broken links across `docs/`, READMEs and fixtures.
**Done when:** no document claims EVOK compatibility or a migration path; the Compat API doc is removed; link check finds only links to not-yet-created packages.
**Refs:** design README · root README · dev README · 01 §11 · basics/01 §3

### M3.2 — Home driver: finalize   `area/home`
Templates and devices — general rules, what is stored, what the UI cannot control. Tails for `local`/`matter` origins. Management split by API kind (inspector vs controller). Device options as JSON in method argument types. Final driver name. Matter mapping table.
**Done when:** 19 has no **Open:**; 37 holds the mapping table.
**Refs:** 19 §2–§8 · 09 §3.1 · 37

### M3.3 — Home: main devices   `area/home`
Deep dive per device type. Per type: intro (what it is for, what not), fields, templates and
their workflow, Matter mapping (part of the mapping table), what a `SET` reports while the
device moves to its target. Matter research per type in `research/matter/`.
Types: `GenericSwitch`, `OnOffLight`, `DimmableLight`, `ColorTemperatureLight`,
`ExtendedColorLight`, `OnOffPlugInUnit`, `TimerRelay`, `WindowCovering`, `Closure`, `DoorLock`, `WaterValve`, `IrrigationSystem`, `ContactSensor`,
`WaterLeakDetector`, `TemperatureSensor`, `HumiditySensor`, `AirQualitySensor`,
`OccupancySensor`, `LightSensor`, `RoomAirConditioner`, `Thermostat`, `Fan`, `VentilationUnit`.
`Thermostat` and `RoomAirConditioner` in their own step, M3.3b; `Fan` and `VentilationUnit` in M3.3f.
`Pump` deferred: a relay pump is an `OnOffPlugInUnit`.
One file per type group under `21-Home-main-devices/`; 21 itself becomes their index as the last step.
**Done when:** 21 covers every listed type; 19 §2.2, 37's mapping table and 20 agree
with it; `research/matter/` holds a note per type with a Matter counterpart.
**Refs:** 19 §2–§6 · 20 §2 · 37 · research/matter

### M3.3a — Rainwater driver and tank   `area/home`
`driver-rainwater`: the rainwater tanks, their valves and the garden pump — refills, transfer to the upper tank, cutoff, alarms — as raw endpoints shown and controlled in the Inspector. Plant in config, mode and settings in KV. Descaler bypass on another PLC over a WS link, a general driver-kit mechanism. Level sensor DS1603DA-3R as a shipped third-party definition. Home side: `RainwaterTank`, a supply valve as the irrigation master, the retention alarm as a `WaterLeakDetector`.
**Done when:** 27 and 21-11 designed; 09 §3.12, 12 §11.5 and 15 §8 agree; 21-08 §3.3 has no Open; 19 §2.2 and 37 agree.
**Refs:** research/15 · 21-08 · 19 §3, §4 · 09 §3.11 · 11 §4.1 · 12 §11 · 15 §8

### M3.3b — Home: thermostat   `area/home`
`Thermostat`: one per room, the room's controller — setpoint, actual temperature (a `TemperatureSensor` role), source policy (hydronic, AC, order, outdoor breakpoint), override, presets, Matter mapping. It runs the room loop and sends requests to its sources: a heating request (`mode`, `level` %) to a central-heating zone (26), power/mode/compensated setpoint to an AC indoor unit (25). Cooling lockout. `SamsungAc` device for the AC specialities (fan, swing, WindFree, quiet/fast/eco, filter, errors). Open: whether `RoomAirConditioner` stays a home type; on which PLC the thermostat runs, as zones live on the boiler-room PLC and a remote import carries home devices only (19 §7).
**Done when:** 21 has its file (21-10); the request contract to 25 and 26 is fixed; 19 §2.2 and 37 agree with it.
**Refs:** research/matter/11 · 19 §3, §7 · 21-04 · 21-08 · 37

### M3.3c — MIM-B19N driver   `area/samsung`
`driver-mimb19n`: Samsung MIM-B19N over Modbus RTU, raw devices per indoor unit and outdoor unit. Configuration and state it holds, indoor-unit list, write pacing, setup of custom NASA registers, local-change detection (remote, SmartThings), remote lock. AI mode: research gap first.
**Done when:** 25 designed; the kinds serve M3.3b's request contract.
**Refs:** research/matter/11 §6 · 11 · 13 · 09

### M3.3d — ISM8i library `wolf-ism8`   `area/heating`
The ISM8i protocol as a library of its own, in its own repository `tomasKavan/wolf-ism8` (created before development): codec with stream reassembly, KNX datapoint types, the datapoint table, a session over any byte stream (ACKs, read-all once, keepalive and silence, checked and rate-limited writes), a TCP server, the web-page info helper.
**Done when:** design/libs 01 designed.
**Refs:** research/19 · design/libs README

### M3.3da — ISM8i driver   `area/heating`
`driver-ism8i`: kapsle's side of the ISM8i, on `wolf-ism8`'s server — config, raw kinds for boiler, system, direct circuit, mixer circuits and modules 1–3, write mapping, liveness to `reachable`.
**Done when:** 24 designed.
**Refs:** design/libs 01 · research/19 · 09

### M3.3e — Central heating driver   `area/heating`
`driver-central-heating`: the building's heating as one system, on the boiler-room PLC. Circuits (mixers 1–5, 1–3 through 24) and zones (rooms → valves on Unipi outputs). Answers zone requests from thermostats: valve duty cycle, exercise, flow guard (one circuit open or a bypass), summer and availability, setpoint correction on mixers 1–3, fallback to open valves when requests stop. Knows no room temperature. How 21-08's `thermal-valve-from-output` relates to it. Holds the desired state per circuit and writes through 24 only on a difference — a whole 0.5 K step with hysteresis, at most every 30 min per circuit (24 §5.2).
**Done when:** 26 designed; M3.3b's zone contract matches it.
**Refs:** research/matter/11 §5, §7 · research/matter/09 §4.3 · 21-08 · 24 · 14 · 15

### M3.3f — AirGENIO driver and ventilation   `area/ventilation`
`driver-airgenio`: a 2VV heat recovery unit with AirGENIO COMFORT control over Modbus RTU, through a Raw Relay Driver — raw devices `airgenio.unit`, `.service`, `.info`; polling, writes, external changes, the unit's timer and clock, service settings and software reset, commissioning. Home side: `Fan` for fans on Unipi outputs and `VentilationUnit` with demand control on the rooms' CO₂, boost, away, night ventilation; Matter as Fan.
**Done when:** 28 and 21-12 designed; 19 §2.2, 19 §3, 37 and 21-02 agree.
**Refs:** research/16 · research/matter/12 · 11 §4, §6, §7 · 12 §5, §9 · 19 §3 · 21-10

### M3.4 — Almanac driver   `area/almanac`
Calendar, clock, sun position, light %, weather forecast, warnings, air. Data sources, offline behaviour. One master per site, replicas on the other PLCs. Home devices `Calendar`, `Clock`, `Sun`, `WindSensor`, `RainSensor`, `Weather`; schedules are rules on `Clock`. A wind DeviceType for `WindowCovering`'s `wind` role (21-06 §3.4). A rain forecast for the rainwater driver's early transfer (27 §11).
**Done when:** 22 and 21-13 designed; 21-06 §3.4 and 27 §11 have no Open; 21-05, 21-08 and 21-10 point schedules to rules on `Clock`; 19 §2.2 and 37 agree.
**Refs:** research/17 · 09 · 19 · 20 · 27 · 21-06

### M3.5 — APIs: common contract and API plugins   `area/api`
What every api must do, whatever it speaks, and how a new one is written. Terms: API module, API plugin, WS extension, relay and mapping apis. State: translation state rebuilt, protocol identity state in `api.<id>`. The gate: auth and ACL in the api; `actor` and `proof` annotations for a driver that needs the user. Consuming drivers: `links()`/`onLink`, introspection, driver loss and return as a client sees it. Errors relayed or mapped. Listening without a declaration. Placement. `ws-kit` as the base of the WS API and the Home API. Writing an api, with MQTT as the example. Absorbs 35 API plugins.
**Done when:** 29 designed; 35 holds the Home API memo; 01 §8, 05 §4, 09 §3.1/§4, 21-09 §1.2 and M3.6, M3.8, M5.4 agree.
**Refs:** 29 · 35 · 01 §2, §8, §9 · 02 §6–§7 · 05 · 09 §6 · 10 §7 · 21-09 §1.2 · 37

### M3.6 — Auth & ACL framework   `area/auth`
A library APIs use, not an API. Upstream identity provider (authentik). Users, roles, keys, devices, client credentials (PLC to PLC). Authentication: SSO, password, PIN, biometrics; local vs full. Assurance levels and how an API reacts (PIN for a lock): what 29's `proof` asks of a caller and how a WS extension fills `actor` (29 §5, 21-09 §1.2). The same proof for an access closure's `open` (`AccessClosure`, 21-07). `driver-auth` with its own SQLite file. Matter exposure of `DoorLock` and access closures moved to M5.6. Example flows, including mobile apps and biometrics.
**Done when:** 30 designed; research doc for the identity provider exists.
**Refs:** 29 · 33 · 10 §7 · 19 §7, §9 · 21-09 §1.2

### M3.7a — Main driver, dynamic config and bootstrap   `area/main`
Configuration written from the Inspector; a static-only configuration stays possible. The static and the dynamic file merged by instance id; static instances are read-only; `drivers: ['*']`. The `main` driver: one per system, in a worker, with a control channel to `main` — config, instances, plugins; validate, apply, revisions, rollback, restart, reload. Secrets marked `sensitive`, kept in a secrets file, read back as refs. The bootstrap api sets up the first WS API and then redirects to it. Values and schemas in their own chapter, used for config too: `ValueType` replaces zod; `checkValue`, `rules`, `helpMd`. What the SPA does when the api serving it reloads. Backup as an admin procedure, stated for developers to write the user docs from. Plugin install: shape only.
**Done when:** 03 and 06 designed; 01, 02, 05 §9, 07 §3, 09, 14 §2, 29 and the 33 and 34 memos agree; `TypedCodec`/`Codecs` renamed to `ValueType`/`Values` everywhere; 03 states the backup procedure.
**Refs:** 01 §2–§4 · 02 · 05 §9–§12 · 07 §3, §7 · 06 · 09 §3.1 · 10 §7 · 14 §2 · 29 · 33 · 34

### M3.7b — Plugins: general rules   `area/plugins`
Every plugin kind in the system in one place — drivers, apis, WS extensions, device types, templates, rule kinds, UI plugins — and the rules they share: manifest, descriptor, config, links, versions. Nested plugin config — a plugin's config inside a module's config (DALI `ctrl`, a WS api's extensions) — and how `validate` and the forms see it. Plugin packages managed from the Inspector: install, update, remove. Then each plugin kind's doc is refined against these rules.
**Done when:** 04 designed; the docs of each plugin kind agree with it; the nested-config Open is closed.
**Refs:** 01 §10 · 02 §6 · 03 · 05 §9 · 06 · 09 · 18 · 19 · 29 §2 · 33

### M3.8 — WS API   `area/api`
Renamed from nextgen. Relays internal messaging. `ws-kit` (29 §2): sessions, hello, relay, fan-out, WS extensions (the contract in 33). The Home API is built on it too. Auth and ACL as WS extensions using 30, reacting to `actor` and `proof` (29 §5). The hello advertises `kapsleVersion` (19 §7). Session language (`hello.lang`, `Accept-Language`, `setLang`) and resolving `LocalizedText` at the edge (06 §4, 07 §7) as the `l10n` WS extension, in 32. Message size, for a `.tgz` uploaded to `installPackage` (04 §12).
**Done when:** 33 and 32 designed; 33 renamed; `api-nextgen` renamed in docs.
**Refs:** 05 · 07 §7 · 06 §4 · 29 · 30 · 33

### M3.9 — Inspector UI: basics and plugin contract   `area/ui`
Users and journeys, the `inspector` WS extension (SPA, plugin assets, client data), connection, module kinds, safety (34). In `34-Inspector-UI/`: the design system and wireframes; common concepts (34-02: layout, visuals and components, the plugin contract — `inspector-driver`, `-app`, `-config`, `-extension`); the generic driver view (34-03-01); the built-in apps (34-04: Overview, Drivers, Logs, Config, Plugins, Console). Generic forms from annotated schemas and `$refs` (06 §4, 09 §3.13); a ref filter that depends on another field of the same form (DALI bus → gear). Plugin management (03 §2.5); who uses a plugin outside config (04 §12). A standalone SPA — loading in the shell app is M5.2. The driver views are M5.3.
**Done when:** 34 has no Open left undeferred; 34-02, 34-03-01 and 34-04 designed, each with its wireframe.
**Refs:** 33 · 03 §2.5 · 04 · 09 · 07 · 17 · 30 · 32

### M3.14 — Documentation revision   `area/docs`
Numbering and reorganisation per the map above, M5's docs included — before code cites sections. Memo text removed from every doc designed in M3. Links, forward references. Brevity, examples, binding definitions. AGENTS.md: the Tester role.
**Done when:** link check is clean; no forward reference without a target; no memo text left in docs designed in M3; AGENTS.md Tester role defined.
Done. Remaining links point at packages and test directories that are not created yet; the memos left are M5's and M3.17's.
**Refs:** dev README §4 · AGENTS.md

### M3.14.1 — Design audit of M3.1–M3.9   `area/docs`
Sanity check of the design as one system, run by subagents, read-only; the report is the input for decisions. Out of scope: topics of M3.15 and later, M5 docs, memo text.
1. **Traits** (9 agents, one per doc cluster): extract the design traits of each doc; note what a coder would have to guess.
2. **Collisions** (9 agents, one per topic: naming, lifecycle, msg, values, access, persist, time, config, home): traits checked against traits of all docs.
3. **E2E** (10 agents, one per flow): core → messaging → driver → api → inspector for boot, read, write, schema, config, plugin, diag, auth, home device, two nodes.
4. **Resources** (5 agents) and **security** (6 agents, by trust boundary).
5. **Synthesis** (3 digests — collisions and coder, E2E, resources and security — then 1 agent for the report): deduplicated, ranked themes with decisions for the human.
**Done when:** the report is delivered; each blocker and major finding has a decision (fix, defer to a named task, reject); accepted fixes are edits in M3.14 or tasks in this file.
Done. Decided for the core, plugins, Modbus stack, system, 1-Wire, DALI, WS API, auth and the Inspector (`.agent-journal/2026-12-09-M3.14.1-audit-decisions.md`). Home devices, the later drivers and node-to-node → M5.12 and M5.13; wear numbers → M5.10; the M4 plan (M3.21) leaves them out.
**Refs:** AGENTS.md

### M3.15 — Packages & dependencies   `area/packages`
Revisit package definitions and bootstrapping. What is exposed, in which package, and who uses it. Adjust dependency-cruiser. Plugin package bootstrapping: `npm` on the PLC, the daemon's install path.

The tool grew from narrow tooling for Unipi devices into a general platform, so packaging and distribution are revisited from the start. Intent:
- **npm is the main channel.** Linux and macOS.
- **One main package** holds the core (main, config, plugins, messaging, common services) and the built-ins (kv store, Modbus I/O driver, 1-Wire driver, system driver, DALI driver, vertical auth with its driver and extensions, localization, WS API, Inspector UI). Everything else is a separate package: the Unipi one (onboard), and Home (home driver, Home API, Home UI).
- **Unipi installation** stays two Debian packages, as designed.
- **Directories:** code, configuration and state are kept apart; a service uses `/etc/kapsle` and `/var/lib/kapsle`, user mode the OS directories; env overrides; the daemon runs as the `kapsle` user in a service and as the invoking user otherwise (basics/01 §3.2, §3.5).
- **Plugins:** types must be available to plugin authors; injection with a factory replaces inheritance, so a plugin imports types only. Plugin authors install the main package anyway, so there is no separate types package.

Step 1, done: plugins are factories with a kit (04 §5.1a); 02, 09, 11, 12, 13, 18, 19, 20, 33, 34-02-03 and basics/02 follow it.
Step 2, done: basics/01 §1.1 and §3 — one `kapsle` package with the built-ins bundled; `@kapsle/unipi`, `@kapsle/home` and the other drivers as plugin packages; `@kapsle/client` and `@kapsle/ui-sdk` published apart; Debian packages `kapsle` (bundles the npm package, needs Node ≥ 24 from NodeSource) and `kapsle-unipi` (replaces `kapsle-data`); plugin types come from `kapsle`; `04` §9 follows.
Step 3, done: the unit file with its limits (basics/01 §3.5); the install path — `npm` spawn, cache, bounds, `staged.json`, `plugins rollback` (04 §9.2–9.3); `@kapsle/ui-sdk` entry points and its types, `KapsleClient` (33 §3.1), and the browser-safe data half of 06 in `@kapsle/client`.
Decided: the Matter bridge is part of `@kapsle/home`; the `mim-b19n` library stays outside the workspace, like `wolf-ism8`, and the driver depends on it through npm; Windows is not a target; node certificates are M5.11.
Code, done: `.dependency-cruiser.cjs` carries every designed package; the packages `messaging`, `modbus`, `api-nextgen` and `driver-extension` are `module-sdk`, `modbus-kit`, `api-ws` and `driver-modbus-io` on disk.
Deferred to the hardware: the hardware and IdP facts of 30 §16.
**Done when:** basics/01 package list matches every design doc; `WORKSPACE_DEPS` covers every designed package.
**Refs:** basics/01 · 01 §11 · 04 §5.1a, §9 · `.dependency-cruiser.cjs`

### M3.16 — Testing: unit test review   `area/testing`
**Done when:** basics/03 tier 1 rules match the final design.
Done. Tier 1 is one module with fakes: no simulator, transport, socket, child process or real clock (basics/03 §1.1). Shared fakes: see M3.16.1. Every design doc's Tests section lists Tier 1 cases first and Tier 2/3 cases after them.
**Refs:** basics/03

### M3.16.1 — Testing: fakes   `area/testing`
Design the Tier 1 fakes. A fake lives in the package that owns the interface (`<pkg>/testing`); `@kapsle/testing` is dissolved. Each behavioural fake has a contract suite that runs against the fake and the real implementation: Tier 1 where no transport is needed, Tier 2 over the simulator otherwise. Each owner doc's Tests section gets a Fakes subsection: control surface and contract cases.
**Done when:** basics/03 §1.1.6–1.1.7 match this; docs 02, 03 (main driver), 04, 05, 07, 09, 10, 11, 13, 16, 18, 24, 30, 33 list their fakes; the coder items are in the M4 plan.
Done. Seven optional `deps` injection points keep Tier 1 off sockets and processes; `FakeIdp` is thin and checked through the real `IdpClient` against captured authentik answers (30 §15.1); a new package `plugin-stage` holds the plugin staging code that `main` and `driver-main` share.
**Refs:** basics/03 · basics/01 · 02 · 03 · 04 · 05 · 07 · 09 · 10 · 11 · 13 · 16 · 18 · 24 · 30 · 33 · `.dependency-cruiser.cjs`

### M3.17 — Testing: Modbus simulator   `area/testing`
The Modbus simulator: Unipi board and extensions from the register-map corpus, RS-485 line behaviour, fidelity policy, stub drivers and apis. 1-Wire and DALI are M5.7. Takes the Tier 2/3 cases that M3.16 moved out of Tier 1 into the design docs' Tests sections, and decides the E2E tooling (browser tests for the Inspector, fixture naming). Hosts the contract tests of basics/03 §1.2.7 and the differential-agreement test of RT-15.
**Done when:** `design/simulator` README, 01 and 05 designed.
**Refs:** design/simulator · 11 · 12 · 13

### M3.18 — Development process and CI   `area/process`
How agents turn a design into merged code: stages of a step, limits, the review checklist, human gates, CI gates, the runner in GitHub Actions and the agents' identities (basics/05-Process). 04-Git follows: Tier 3 is not required until a milestone enables it; agents branch, commit and open PRs; the Controller's approval merges, the maintainer only at the gates. `AGENTS.md` gets the Project manager, Controller and Writer roles.
**Done when:** 05-Process has no Open; 04-Git, `AGENTS.md` and `plan/README.md` agree with it; the workflows and gates M4 step 0 builds are listed; the maintainer's one-time GitHub setup is in 05-Process §10.
**Refs:** basics/05-Process · basics/04-Git · basics/03 · `AGENTS.md` · `.github/`

### M3.19 — User documentation   `area/docs`
Structure and rules of `docs/user/`: audiences (installer/administrator, integrator, Inspector user), numbering and layout, how a document reads (short, task first, example first, plain English), the "not implemented yet" banner and when it goes, and that the Writer runs every command it documents.
**Done when:** `docs/user/README.md` states audiences, layout and rules; `01-Access-and-security.md` follows them; the Writer role points there.
**Refs:** docs/user · dev README §4 · `AGENTS.md`

### M3.21 — Development plan   `area/plan`
Plan M4 — core implementation — as GitHub issues (basics/06-Planning): milestone `M4` with a general description, one Feature per step (which packages, in which order, each with its tests; each fake ships with its owner package), blocked-by relations, grouped in Phase issues (06 §4). Step 0 is a `Manual` Feature: it scaffolds the missing packages and builds the CI gates and workflows. The first feature step is `Values` and schemas (06), as the pilot. Features follow the body format of 06 §6; the Project manager plans their Tasks (basics/05-Process). M3.17, M3.18 and M3.19 move to Design issues in milestone `M3`; this file then points to them.
Every Feature has a Design issue; when the design exists, it is closed at once with the link to it (06 §1). Every item of `STATUS.md` becomes part of a Feature body.
**Done when:** milestone `M4` exists with its Features, Design issues and relations; M4 is `planned` in `roadmap.md`; the three M3 tasks are issues; `STATUS.md` is deleted.
**Refs:** this file · `STATUS.md` · basics/05-Process · basics/06-Planning
