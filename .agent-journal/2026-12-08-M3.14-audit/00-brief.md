# M3.14.1 — design audit: shared brief

Every audit agent reads this file first. Session with Tomas; role of the agents: **Human's sparring partner** (AGENTS.md) — they change nothing except their own output file in this folder. The "Controller/sanitizer" role has no path defined yet; this audit borrows the sparring-partner rules and the coder's reading path.

## 1. Goal

Check the design docs of M3 (up to and including M3.9) as one system:

1. **Traits** — find the design traits of each doc and check them against traits of all other docs: do they collide?
2. **E2E** — follow each important trait through core → messaging → driver → api → inspector: is every hop designed and do hops agree?
3. **Coder view** — what would a developer have to guess?
4. **Resources** — what do the design decisions cost in CPU, RAM, disk, wear, bus time, network?
5. **Security** — what can an attacker (or a mistake) do?

Findings are input for Tomas' decisions. Nobody fixes docs in this audit.

## 2. Scope

Docs under `docs/dev/design/kapsle/` (working tree — it holds uncommitted M3.14 edits; the working tree is the truth), `design/libs/01-wolf-ism8.md`, and `design/basics/02-Coding.md` as the rule book.

**Out of scope** (later tasks own them — do not report on them):
- M3.15: package list and dependencies (basics/01, `WORKSPACE_DEPS`, dependency-cruiser), plugin package bootstrapping (host's `@kapsle/*` seen from a plugin, `npm` on the PLC, daemon install path), the `@kapsle/ui-sdk` and wire-types packages, TLS other than files, hardware and IdP facts to be settled on hardware, library placement (`mim-b19n`, `wolf-ism8` repos).
- M3.16 basics/03 tier-1 rules, M3.17 the Modbus simulator, M3.21 the M4 plan.
- M5 docs and topics: 23 (2N), 31 (shell app), 35 (Home API), 36 (Home UI), 37 (Matter bridge), 34-03-02 and later (driver views), main plugins, PIN uniqueness, test rig, 1-Wire/DALI simulators.
- Docs `design/simulator`, `design/test-rig`, `research/` (research is input, not binding; cite it only to explain a number).
- Memo text. A doc marked as memo or a section with a memo banner is not binding (AGENTS.md "Temporary, but binding"). Do not audit it, do not cite it.
- Link checks, numbering, typos, style — M3.14 does them.
- An **Open:** item that a doc already defers to an out-of-scope task. In scope only when it blocks an in-scope E2E path.

Where an in-scope doc *promises* something to an out-of-scope doc (e.g. 29 promises 35 a contract), the promise is in scope; the other side is not.

## 3. How to work

- Reading path: `AGENTS.md`, `README.md`, `docs/dev/README.md`, `design/basics/02-Coding.md`, `design/kapsle/README.md`, `01-System-architecture.md`, then your assignment (§6), then other docs only as far as a check needs them. Docs are cited by number: `09 §3.4`, `21-06 §2`. Sections are numbered in the headings.
- Shell: use `device_bash`; the repo is at `$HOME/mnt/kapsle`. Use `grep -n` and `sed -n` for reading parts; read your assigned docs in full.
- **Verify before you report.** Re-read the cited text. Quote the shortest evidence (≤ 1 line) or give the section. A finding without evidence is dropped by the synthesis.
- Tag each claim: **[V]** stated in a doc (with §), **[I]** inferred by you, **[GAP]** the docs are silent where a decision is needed. No tag = dropped.
- Plain English, short sentences, examples over paragraphs (AGENTS.md rules 7, 8). A resolution is a short interface, example, or one-line rule — not an essay.
- Write only your output file `$HOME/mnt/kapsle/.agent-journal/2026-12-08-M3.14-audit/<id>.md`. Never edit anything else. Never cite the journal in docs.
- Do not run the repo's code. Do not install anything in the repo.
- Finish with a final message of ≤ 15 lines: file path, counts per severity, the 3 most important findings.

## 4. Formats

### 4.1. Trait (wave 1)

A **trait** is a statement of the design that another doc, layer or coder can depend on or contradict: an interface shape, invariant, name rule, ordering, default, limit, error code, ownership, persistence rule, lifecycle step. Not a trait: an algorithm detail nothing else can touch (those go to coder findings if unclear). Aim ≤ 150 traits per cluster; pick the load-bearing ones.

One line each, pipe-separated, identifiers verbatim in backticks (so later agents can `grep`):

```
T-09-014 | 09 §3.4 | drv,msg | access,msg | `Handle.set()` answers after the driver accepted, not after the hardware echo | `set`, `accepted`
```

Columns: id · doc § · layers (`core msg drv api ui home auth plug`) · topics (one or more of: `naming lifecycle msg values access persist time config home`) · statement ≤ 25 words · key identifiers. Add the topic `res` when the trait holds a number, limit, interval, buffer or a cost; `sec` when it matters for security. Id = `T-<doc number>-<nnn>`; for 21-xx use `T-21-06-001`.

### 4.2. Coder finding (wave 1)

```
C-core-003 | blocker|major|minor | 05 §4.2 | kind | what is unclear | what a coder must guess | suggested clarification (short example)
```

`kind`: `undefined-type`, `undefined-default`, `undefined-error`, `ordering`, `ambiguous-term`, `missing-example`, `hidden-dependency`, `unbounded` (no limit stated), `inconsistent-inside-doc`, `not-testable`.
Severity: **blocker** — the coder cannot proceed or will very likely build it wrong; **major** — a guess is likely to differ from the intent; **minor** — a detail the coder can settle (AGENTS.md: small undocumented things are fine).

### 4.3. Finding (waves 2–4)

```
<id> | severity | docs § (all sides) | finding [V/I/GAP] | evidence | proposed resolution (short) | decision? Y/N
```

Collision findings name **both** sides with §. E2E findings name the **hop** (`api → driver`). Severity: **blocker** (two docs cannot both be implemented), **major**, **minor**. Group findings under a short heading per theme. End the file with "Checked and consistent" — a list of the traits/hops you checked that agree (so nothing is re-checked).

### 4.4. Resource finding (wave 3, R)

Tables with the assumptions on top. Show the arithmetic (`33 B × 120 devices × 1 Hz = 4 kB/s`). Mark every number [V] doc, [I] estimate, [GAP] unknown. Never invent hardware specs: take them from `research/` (cite the file) or mark [GAP]. Per item: cost, where it grows (per instance, per device, per client, per second), the doc's limit if any, verdict `ok | watch | risk`, and a cheap design remedy if `risk`.

**Reference deployment** (audit assumption, adjustable with a stated reason): one Unipi Patron-class PLC; onboard + 3 extensions on the internal RS-485 bus plus one external RS-485 line with 2 devices; 10 1-Wire sensors; 1 DALI bus with 20 gear; ~120 home devices from templates, 40 rules; drivers: main, kv, system, modbus, onboard, extension, onewire, dali, home, almanac, 1 heating, 1 ventilation; `api-ws` with 3 clients (Inspector Overview open, a script, an Inspector Console); 1 plugin package installed; 60 days uptime.

### 4.5. Threat (wave 3, S)

```
S-edge-004 | STRIDE letter | asset | trust boundary | threat (who does what) [V/I/GAP] | existing mitigation (doc §) | gap | severity | recommendation (short)
```

Severity: **critical** (remote, no credentials, or physical-safety effect), **high**, **medium**, **low**. Name the attacker: unauthenticated LAN client, authenticated low-role user, malicious plugin author, compromised IdP, stolen phone, curious neighbour on Wi-Fi, a bug. Physical-safety effects (lock, garage door, valve, heating, window) are always at least **high**.

## 5. Output layout (folder `.agent-journal/2026-12-08-M3.14-audit/`)

| Wave | File | Content |
|---|---|---|
| 1 | `w1-<cluster>.md` | `## Traits` (4.1) and `## Coder findings` (4.2) |
| 2 | `b-<topic>.md` | collisions on one topic (4.3) |
| 2 | `f-<flow>.md` | one E2E flow, hop table + findings (4.3) |
| 3 | `r-<area>.md` | resource analysis (4.4) |
| 3 | `s-<boundary>.md` | threats (4.5) |
| 4 | `z-report.md` | synthesis for Tomas |

## 6. Assignments

### Wave 1 — one agent per cluster: extract traits + coder view

Read the cluster in full. Traits first, then re-read as a coder who has to implement it from this doc, `basics/02` and the docs it depends on, and nothing else.

| Id (`w1-…`) | Docs |
|---|---|
| `core` | 01, 02, 03, 04 |
| `msg` | 05, 06, 07, 08, 09 |
| `base` | 10, 11, 12, 13, 14, 15 |
| `bus` | 16, 17, 18, `design/libs/01-wolf-ism8.md` |
| `home` | 19, 20, 21 (index), 21-01 … 21-05 |
| `dev` | 21-06 … 21-13 |
| `hdrv` | 22, 24, 25, 26, 27, 28 |
| `api` | 29, 30, 32, 33 |
| `ui` | 34 and `34-Inspector-UI/` (34-02, 34-03-01, 34-04-01 … 34-04-06; not the HTML kit) |

### Wave 2 — collisions by topic (`b-…`)

Read all `w1-*.md` trait lines for your topic (`grep -h '| <topic>' …` — also read traits tagged `res`/`sec` only if your topic needs them). Group traits by what they talk about, compare pairs across docs, and open the source text of every suspected collision before reporting it. Also look for the opposite: two docs that define the same thing twice, and a name used with two meanings. Topics:

| Id | Topic | Look at |
|---|---|---|
| `naming` | ids, addresses, tails, kinds, groups, instance ids, namespaces, `$` and `$ext` addresses | one name, one meaning; uniqueness scope; who owns the grammar |
| `lifecycle` | construct/configure/run/reload/drain/stop, startup degrade, restart, relink, worker death, bootstrap | order of steps across main, runner, driver-kit, api-ws, extensions |
| `msg` | request/response/event, envelope, deadlines, error codes and kinds, `seq`, coalescing, 4429, subscriptions, `Origin`, `Actor`, close codes | one code, one meaning; every layer maps errors the same way |
| `values` | `ValueType`, `Values`, units, unknown vs absent, `LocalizedText`, `sensitive`, `record`, `pattern`, limits, schemas of endpoints vs config | one type system; conversions at edges |
| `access` | access marks, scopes, `actor`, `proof`, levels, ACL filtering, `administer`/`manage`, delegation | who can do what, enforced where |
| `persist` | KV namespaces, `ctx.state`, "nothing saved", restart behaviour, revisions, secrets, SQLite files, ring buffers, `localStorage`/user data | owner of every persisted thing; what survives restart |
| `time` | timeouts at every layer, poll intervals, timers, clock/DST, keepalive, debounce, rate limits, unit conventions (ms vs s) | timeouts nest correctly; units agree |
| `config` | static/dynamic merge, `ValueType` config, plugin kinds, manifest, `KindDefinition`, templates, bundles, rule kinds, `meta`, defaults | one config model; names and defaults agree |
| `home` | home vocabulary: device types, roles, templates, `reason`/`fault` enums, conventions of 21 §1 vs each device doc and driver doc (22–28) | shared conventions followed everywhere |

### Wave 2 — E2E flows (`f-…`)

For each flow, build a **hop table**: hop · owner doc § · message/interface names · what is guaranteed · what happens on error/timeout/disconnect. Then look for: a hop nobody owns, two names for one thing, a shape that changes between hops without a documented conversion, error paths that stop at a hop, state that can be lost on the way, an assumption one layer makes that the next does not give. Include reconnect and restart behaviour. Use traits from wave 1 as the index, the docs as the truth.

| Id | Flow |
|---|---|
| `boot` | cold start: static config → `main` → spawn drivers/apis → bootstrap api → `api-ws` → Inspector SPA served; also a start with a failing driver |
| `read` | a value from hardware to the screen: Modbus → hw-modbus-kit → onboard endpoint → messaging → `api-ws` relay → acl → Inspector generic view; subscription, `seq`, coalescing, stale/unknown, reconnect |
| `write` | a control action from the screen to hardware and back: Inspector control → `api-ws` → auth/acl, `proof` → relay → driver-kit validation → driver → Modbus write → result/echo → UI feedback; errors, timeout, `mutates`, confirm |
| `schema` | introspection to forms: endpoint schema, groups, `$refs`, `LocalizedText`, `l10n` extension → generic driver view and config forms |
| `config` | config change: Inspector Config draft → `main:validate` → `apply` → `ReloadPlan` → relink → `api-ws` reconnect → UI rebase, rollback |
| `plugin` | plugin package: Plugins app → `main:installPackage` → generations → registry → kinds → `restartDaemon` → `/ui/plugins.json` → browser module load → host context (stop at M3.15 topics) |
| `diag` | failure and diagnostics: driver crash, bus loss, device offline → `$links`/`$health` → api → Overview/Drivers notifications; logs → system driver → `LogQuery` → Logs app; Console raw wire |
| `auth` | login and session: local and site IdP → hello → token renewal → close codes → Inspector reconnect → user data in `kv` |
| `home` | a home device: relay/DI → onboard → home driver role/template → device type → rule → actuator; how the Inspector shows and controls it (light, window covering, a door lock) |
| `nodes` | two nodes: `RemoteLink`, node keys, delegation, `Actor.via`, replica of the site IdP, Inspector reaching a second node |

### Wave 3 — resources (`r-…`) and security (`s-…`)

Wave 3 agents may read all wave 1–2 files; every claim is verified in the docs.

| Id | Area |
|---|---|
| `r-process` | worker/thread model, isolates and event loops per instance, message copying, startup time, memory baseline vs the Patron's RAM, generations on disk |
| `r-bus` | Modbus scan budget (research/08), shared RS-485, 1-Wire, DALI, ISM8, MIM `gapMs`, heating switch counters; CPU of polling loops |
| `r-storage` | every write path: KV/SQLite, auth DB, logs, almanac ring buffer, config revisions, secrets, persisted state, journald; flash wear; backup size; growth without bound |
| `r-fanout` | subscriptions, coalescing, session limits, introspection and schema payload sizes, schema/l10n caches, per-session memory; Inspector browser memory and polling (Logs 2 s, 2000 lines, 500 console lines, Overview subscriptions) |
| `r-home` | rules evaluation, almanac computing, heating PI loops, template/bundle instances, scale: 120 devices × 40 rules; cost multiplied across layers (device → driver → api → UI) |
| `s-edge` | `api-ws`, bootstrap api (plain HTTP, no auth), `/ui`, `/upload`, `/health`, extensions' routes; TLS, Origin/CSWSH, limits, DoS, mDNS leakage |
| `s-authz` | 30 end to end: tokens, sessions, keys, levels, `proof`, PIN, ACL filtering and gaps, close codes, `actor` overwrite, offline replica |
| `s-plugins` | plugin supply chain and execution: npm/`.tgz` install, `@kapsle/*` host copy, import map, UI plugin modules in the browser with host privileges, generations and rollback, `administer` |
| `s-secrets` | config, `sensitive`, secrets file and refs, `main` control channel, backup, logs and introspection leaking values, `Console` app |
| `s-physical` | physical-safety paths: locks, garage doors, valves, heating, windows; interlocks, fail-safe after restart, `proof` gating, third-party inbound protocols (ISM8 server, MIM), raw Modbus, extension driver, `RemoteLink` writes |
| `s-nodes` | multi-node trust: node keys, peers, delegation, `Actor.via`, site IdP replica, enrolment, canonical names and certificates (files only) |

### Wave 4 — synthesis (`z-report`)

Read every output. Deduplicate; merge findings that share a root cause; rank by severity and by how many E2E paths they break; spot-check ≥ 15 % of blocker/major findings against the docs (drop or downgrade what does not hold); list "decisions for Tomas" with options and a short example each; list findings that belong to M3.15+ (report separately, do not rank). End with a table: finding · docs to edit · suggested owner task.
