# kapsle research notes

**This is research - not design document**. Holds gathered facts and deliberation results. Use it for context, but don't consider it as binding design guideline.

Background research for **kapsle** — a Node.js / TypeScript drop-in replacement for
Unipi Technology's EVOK API.

Compiled 2026-07-27. Reference implementation studied: `UniPiTechnology/evok`
at commit `47c95c8` (branch `main`, latest tag **3.0.6**, 2025-09-02).

## Project premise

- **Target**: EVOK **3.x** compatibility only. v2 is out of scope (upstream itself
  declares v2→v3 migration unsupported).
- **Compatible surface**: all APIs (REST, JSON, Bulk, WebSocket, Webhook, JSON-RPC),
  the `config.yaml` tree, `hw_definitions/*.yaml`, and the aliases file.
- **Device self-description**: same model as EVOK — device identity from the OS image
  (`unipiid` / `unipi-os-configurator` → `autogen.yaml`) plus per-model hardware
  definition files.
- **Primary goal**: stability and reliability. The Python implementation is a decade of
  accumulated fixes with a long tail of open, known defects; we inherit the *interface*,
  not the *design*.
- **Secondary goal (not v1)**: a lower-level local transport (unix socket / in-process
  API) so co-located low-latency consumers don't have to pay for HTTP/WS.

## Files

| File | Contents |
|---|---|
| [`00-sources.md`](00-sources.md) | Annotated source index: what we read, where it lives, what is machine-readable, what could not be obtained. |
| [`01-evok-api-surface.md`](01-evok-api-surface.md) | The compatibility contract. Routes, per-device-type payload shapes, WS/webhook/bulk/RPC semantics, error shapes, and **every doc↔code discrepancy found**. |
| [`02-hardware-model.md`](02-hardware-model.md) | Unipi product families, sections/coprocessors, identification registers, Modbus register-map conventions, per-family behavioural forks. |
| [`03-config-and-hw-definitions.md`](03-config-and-hw-definitions.md) | `config.yaml`, `autogen.yaml`, aliases file, `hw_definitions` schema — with the parsing rules and traps. |
| [`04-known-bugs-and-lessons.md`](04-known-bugs-and-lessons.md) | Condensed bug archaeology and the design rules it implies, ordered by severity. |
| [`05-kapsle-design-notes.md`](05-kapsle-design-notes.md) | Open design questions and decisions to make before implementation, incl. the low-level transport idea. |
| [`06-register-maps.md`](06-register-maps.md) | The official Modbus map corpus in `docs/modbus-reg-map/`: inventory, CSV schema, the gaps it closed, and a correction to `02`. |
| [`07-client-compatibility.md`](07-client-compatibility.md) | What must be byte-compatible for the Node-RED / Home Assistant baseline: 22 hard requirements from reading every known EVOK client, plus the surface nobody uses. |
| [`08-latency-and-scan-budget.md`](08-latency-and-scan-budget.md) | Why a full xS11 read takes 16 ms, what the levers are, and the scan-scheduling constraints that follow. |
| [`09-test-hardware-coverage.md`](09-test-hardware-coverage.md) | What the available Patron/Gate units exercise, the coverage gap on the highest-severity bug, and purchasing priorities. |
| [`10-test-kit.md`](10-test-kit.md) | The three-tier test kit: generated simulator, hardware-in-the-loop rig with software-controlled fault injection, soak and client acceptance. Designed to be driven by agents, not humans. |
| [`11-roadmap.md`](11-roadmap.md) | Sequencing **rationale** — why the phases are ordered as they are, and what agent-driven development demands. Its M-numbered phases predate the N0–N10 restructure in `15`, which is itself now superseded. Read for the arguments, not the order. |
| [`12-modularisation.md`](12-modularisation.md) | **The 2026-08-12 re-steer**, in full: drivers / APIs / main, the addressing scheme, introspection as the source of compat's table, the config and message sketches, and every alternative rejected along the way. Recorded at the time as ADRs 0001–0004; this file carries the reasoning those compress, and outlives them. |
| [`13-config-and-hw-definition-format.md`](13-config-and-hw-definition-format.md) | The proposed config and hardware-definition format, in detail. Was `plan/hw-definition-format.md`. |
| [`14-bug-dispositions.md`](14-bug-dispositions.md) | Every known EVOK finding and the disposition proposed for it. Was `plan/bug-dispositions.md`. |
| [`15-rainwater-tank.md`](15-rainwater-tank.md) | The rainwater tank's sensors and measurement: DYP DS1603DA-3R ultrasonic level sensor, a 4–20 mA pressure sensor on a pipe, smoothing, the descaler bypass. Feeds 27 and 21-11. |
| [`16-airgenio.md`](16-airgenio.md) | 2VV Venus heat recovery unit with AirGENIO Comfort over Modbus RTU: interface, control/status/service registers, modes (manual, DCV, boost, nobody, night ventilation, fire), discrepancies between 2VV's documents. Feeds a future AirGENIO driver and 21's `Fan`. |
| [`17-almanac.md`](17-almanac.md) | Almanac candidates per consumer: calendar and holidays, sun position and times, light % (clear-sky index, sunshine, cloud models, per-facade GTI), weather variables from Open-Meteo and MET Norway, ČHMÚ CAP warnings, air quality and pollen, provider terms, offline behaviour. Feeds 22 (#21). |
| [`18-mim-b19n.md`](18-mim-b19n.md) | Samsung MIM-B19N on an FJM multi-split: compatibility, addresses and SEG5, the register map checked on the manual's pages, custom NASA registers, mode conflict and defrost, AI modes, line budget, the `mim-b19n` library and its differences from the manual. Feeds 25. |
| [`19-ism8i.md`](19-ism8i.md) | Wolf ISM8i: the BAOS-style protocol at byte level (frames, ACK, read-all, writes, reassembly), connection and the silent drop, KNX encodings and where implementations differ, the datapoint table, writes, the BM-2/MM system behind it, CGB-2-38. Feeds 24, a new ISM8i library, and 26. |
| [`20-ui-library.md`](20-ui-library.md) | UI library for the Inspector SPA: the PrimeUI license of PrimeVue 5 and why it does not fit kapsle, MIT candidates (Nuxt UI v4, OpenVue, Vuetify…), PrimeVue 5 vs Nuxt UI v4, open points — Tailwind and plugin panels, offline icons. Feeds 16 (#27) and basics/02 §8. |
| [`21-unipi-product-ids.md`](21-unipi-product-ids.md) | EVOK's autogen tables: family codes and product id → board codes. Feeds 14 §4. |

## Subdirectories

| Path | Contents |
|---|---|
| [`modbus-reg-map-notes/`](modbus-reg-map-notes/README.md) | What is *ours* about a Unipi register map: how a source was read, what a transcription inferred, what to verify first. |
| [`matter/`](matter/README.md) | Matter device types per home `DeviceType` (19, 21): spec, real devices, Apple Home support. |
| [`auth/`](auth/README.md) | Auth and ACL for 30 (#23): identity providers (authentik), sessions and tokens, auth levels and step-up, authorization models, replica and offline, client apps; the way forward and decisions. |
| [`derived/`](derived/) | Generated data: `model-io-census.csv`, DI/DO/RO/AI/AO/LED counts per model and section (83 rows). Use to validate hardware definitions at load time. |
| [`appendix/`](appendix/) | The two full unedited reports the condensed notes were written from, and vendor documents (2VV AirGENIO, DS1603DA, Foxtron DALI ASCII protocol). |

## Evidence conventions

Used consistently across these notes:

- **[V]** — verified against a URL, a commit, or a file we read.
- **[V-src]** — verified by reading EVOK 3.0.6 source.
- **[I]** — inference; flagged so it is never mistaken for fact.
- **[GAP]** — known unknown; the source is an image, a binary, or simply doesn't say.

Do not promote an `[I]` to a fact during implementation without re-verifying — several
of them (register offsets, baud-rate encodings) would produce silently wrong hardware
behaviour if wrong.
