# M5 — Design II

Design the parts M3 left out of the core. Tasks run in the order listed.

**A design task is done when:** the document has no memo banner; it has no **Open:** item, or each one is deferred with a reason and the task that closes it; documents citing it are updated; `STATUS.md` is updated.

Target numbering is [M3's document map](M3-design.md#document-map).

## Tasks

### M5.1 — 2N access driver   `area/2n`
A driver for 2N Access Unit 2.0 / IP Verso 2.0 over the HTTP API: switches, door state, I/O, events over `log/subscribe`/`log/pull`, `grantaccess` for a user. API account and secrets via 30. Map from the identity provider's users to 2N users; the 2N's users come from the identity provider through Access Commander — the driver never writes the 2N directory. DeviceTypes for `lock-from-2n`'s roles.
PINs: the identity provider drives Access Commander's directory, the clear PIN readable only by its LDAP account (30) — and a PIN uniqueness check that leaks nothing, with generated PINs (30 §16).
**Done when:** 23 designed; 21-09 §3.2 has no Open.
**Refs:** research/matter/08 §4 · 21-09 §3.2 · 30 · 09

### M5.2 — Shell app (mobile/desktop)   `area/shell-app`
What it is and how it's used. Multi-user, multi-PLC, multi-app: what an app (inspector, Home UI) must provide to load in the shell. Platforms, framework. Authorization via 30, biometrics. Push notifications, Matter BLE pairing. Route choice — LAN by mDNS, else the canonical name — discovery of advertised nodes and enrolment by the node key (30).
**Done when:** 31 designed; framework research doc exists.
**Refs:** 30 · 34 · 36

### M5.3 — Inspector UI: driver views   `area/ui`
`inspector-driver`s on M3.9's contract (34 §4): system, extension, onboard, 1-Wire, DALI (with commissioning workflow); Home config and control.
**Done when:** 34-03-02 to 34-03-06 designed with wireframes; Home's view designed.
**Refs:** 34 · 14 · 15 · 16 · 17 · 18 · 19

### M5.4 — Home API   `area/api`
On `ws-kit` (29 §2); understands only the home driver. Relays the subset of management 19 §8 lists. Storage for WS clients not served by their own extension — scripts, the shell app (29 §6).
**Done when:** 35 designed; 29 §6 has no Open.
**Refs:** 33 · 19 · 20 · 30

### M5.5 — Home UI   `area/ui`
Structure, logic, typical users, wireframes, mobile vs desktop vs kiosk, frameworks, design guide. UX is the priority. Grouping (rooms, topics). Limited set of controls, all defined. Rule definition. Matter pairing.
**Done when:** 36 designed, wireframes committed.
**Refs:** 35 · 19 §9 · 20 · 21 · 31

### M5.6 — Matter bridge API   `area/api`
Exposes home devices as Matter bridged devices. Exposure of `DoorLock` and `AccessClosure` with their proof (21-09 §4, 21-07 §4, research/auth/07 D23).
**Done when:** 37 designed.
**Refs:** 37 · 19 · 21 · 29

### M5.7 — Testing: 1-Wire and DALI simulators   `area/testing`
On M3.17's Modbus simulator: 1-Wire buses, DALI buses.
**Done when:** `design/simulator` 02 and a DALI file designed.
**Refs:** design/simulator · 16 · 18

### M5.8 — Test rig: hardware design and wiring   `area/rig`
**Done when:** schematic and wiring committed under `design/test-rig`.
**Refs:** design/test-rig · research/09

### M5.9 — Test rig: master unit controller and testing software   `area/rig`
**Done when:** `design/test-rig` controller and software designed.
**Refs:** design/test-rig · basics/03 §1.3

### M5.10 — Test rig: test definition   `area/rig`
Includes the performance baseline (idle CPU, scan timing, API latency) — no capture from stock EVOK.
**Done when:** test definition format, initial test set and baseline designed.
**Refs:** design/test-rig · basics/03 §2

### M5.11 — Node certificates   `area/auth`
How a node gets its own certificate: Let's Encrypt by DNS-01, and IP + self-signed by the node key (30 §12). Certificates from files are already designed (33 §10).
**Done when:** the acquisition and renewal flows are designed; 30 §12 and 33 §10 follow.
**Refs:** 30 §12 · 33 §10, §14

### M5.12 — Home and the later drivers: audit decisions and plan   `area/home`
The M3.14.1 audit findings for home devices and rules (19–21) and the drivers 22–28 (almanac, ISM8i, MIM-B19N, central heating, rainwater, AirGENIO) get a decision each; then the implementation plan for them, like M3.21's for the core.
**Done when:** each blocker and major finding of those docs has a decision (fix, defer to a named task, reject); accepted fixes are edits; an implementation plan exists.
**Refs:** `.agent-journal/2026-12-08-M3.14-audit/` · 19–28

### M5.13 — Node-to-node   `area/nodes`
`RemoteLink` (09 §3.12), `modbus-remote` (11 §4.1), `remote` devices (19 §7), node keys, delegation and the site IdP replica (30 §11, §7.1): the audit's findings on them get a decision, then the code is planned. Needed by every setup of more than one PLC.
**Done when:** each audit finding on node-to-node has a decision; the four docs follow; an implementation plan exists.
**Refs:** 09 §3.12 · 11 §4.1 · 19 §7 · 30 §11 · audit `s-nodes.md`
