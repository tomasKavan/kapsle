# r-fanout — resources: subscriptions, event rate, schema payloads, session memory, browser

Wave 3, area `r-fanout` (brief §6). Reads: `w1-api`, `w1-ui`, `f-read`, `f-schema`, `f-auth`, `f-diag`, `f-plugin`, `b-persist`, `b-msg`; source docs re-read: 05 §5–7, 09 §4, 10 §8, 12 §9, 14 §8, 15 §5, 16, 17 §4/§7, 32 §5, 33, 34 §3/§5, 34-03-01 §5.4, 34-04-01, 34-04-03, 34-04-06. Nothing was run. Tags: [V] doc, [I] my estimate, [GAP] unknown.
Out of scope here (owned elsewhere): worker model and baseline RAM (`r-process`), bus time (`r-bus`), flash wear (`r-storage`), 120 devices x 40 rules CPU (`r-home`), attacker view (`s-edge`).

## 1. Assumptions (reference deployment of brief §4.4)

| # | Assumption | Tag |
|---|---|---|
| A1 | Patron-class PLC, RAM **1 GB**. The table reads "i.MX 8M Mini, 1 GB / 8 GB eMMC" (research/02 §2). CPU clock and per-event cost are not in research. | [V] research/02 §2; CPU [GAP] |
| A2 | Per-send cost of one WS event (stringify + hooks + write) = **50 us**, only to turn sends/s into a CPU share. Replace with a measurement. | [GAP] assumed |
| A3 | Scan rates: onboard `{fast 100, medium 500, slow 5000}` ms; extension `{fast 200, slow 5000}` ms; 1-Wire scan 60 s. | [V] 14 §8, 15 §5, 16 §5 |
| A4 | Polled field counts: ONB 16 DI (fast), 4 AI; EXT 3 units x (8 DI + 2 AI) = 24 DI + 6 AI (fast 200); external line 2 devices x 3 readings = 6 (slow); 1-Wire 10. Channels (RO, LED, AO, DO) are not polled: event on change only. | [I] |
| A5 | Devices per driver: ONB 60, EXT 84, onewire 10, dali 23, home 120. Subscribable addresses on the PLC about 1,500 (home 120 x about 10 = 1,200, rest 300). | [I] |
| A6 | Wire sizes (built from the doc shapes, `json.dumps` compact): DI event `{address,seq,value:{value,counter,polled}}` **125 B**; channel event **54 B**; `SYS:load` event with 6 mounts **816 B**; one `LogLine` with 4 fields **199 B** (+ about 1.5 kB with an `err` stack); `log` CALL with a journald-style cursor **244 B**; `DeviceRef` **73 B**; the DI kind of 09 §4 (3 fields) **489 B**. | [I] measured on doc samples |
| A7 | Frame overhead per event, one event per TCP segment, TLS on: Ethernet+IP+TCP 54 B + WS 2 B + TLS record about 22 B = **about 80 B**. So a DI event is about 205 B on the wire. | [I] |
| A8 | Sessions: S1 Inspector Overview tab, S2 script (8 DI + 2 AI on ONB, 4 home device tails), S3 Inspector Console tab (one DI subscribed). Each Inspector tab also holds the baseline of section 3. | [I] |
| A9 | `<system>:load` scan interval is not stated in 17 §4 ("an ordinary `scheduleRepeating` scan"). I use **1 s** as the worst case, 5 s as the soft case. | [GAP] |
| A10 | Event policy A = "emit per scan" (the trap in fread-001: `polled.readAt` changes every scan); B = emit only when value or `stale` changes; C = B + AI dead-band + per-session `coalesceMs` 250. Docs today say neither A nor B for Modbus (fread-001). | [I] |

## 2. Events and bytes per second

### 2.1. Sources on the PLC (before any session)

| Source | Fields | Rate each | A: per scan | B: on change | Arithmetic |
|---|---|---|---|---|---|
| ONB DI `@` | 16 | fast 100 ms | 160 ev/s | edges only, about 1 ev/s site-wide [I] | 16 x 10 |
| ONB AI | 4 | medium 500 ms | 8 ev/s | 8 ev/s (noise changes every scan; no dead-band in docs [GAP]) | 4 x 2 |
| EXT DI | 24 | fast 200 ms | 120 ev/s | edges | 24 x 5 |
| EXT AI | 6 | fast 200 ms | 30 ev/s | 30 ev/s | 6 x 5 |
| External line readings | 6 | slow 5 s | 1.2 ev/s | about 1 ev/s | 6 / 5 |
| 1-Wire | 10 | 60 s | 0.17 ev/s | 0.17 ev/s | 10 / 60 |
| Home fields | about 1,200 | change; `onForRemaining`, `remainingS`, `current` once a second while running [V 21-01, 21-08, 21-06] | 0 to about 10 ev/s | same | 10 covers moving |
| **Total polled** | 60 | | **about 319 ev/s** | **about 40 ev/s** (38 of it AI noise) | 168 + 150 + 1.2 + 0.17 |

[V] A is what 12 §9 literally says: `startScanLoop` calls `updateFromScan` after every successful scan and nothing in 12 says when `emit` runs (fread-001). [V] 33 §6.3 coalescing only works when the socket buffer is above `highWaterBytes`, so in normal state **every driver event goes out** (see R-fanout-002).

Internal consumers (not the Inspector): the home driver subscribes the source fields of its templates (19 §3). DI-sourced devices are at most 40 (the DIs that exist, A4). Policy A: 16 x 10 + 24 x 5 = **280 ev/s** over the UDS links onboard/extension -> home, each about 125 B = 35 kB/s of JSON parsed by the home worker, with no Inspector open. Policy B: only edges. Handed to `r-home` / `r-process`. [I]

### 2.2. On the wire to clients, reference deployment

| Session | Subscribes | A: ev/s | A: kB/s payload | B: ev/s | B: kB/s | C: ev/s | C: kB/s |
|---|---|---|---|---|---|---|---|
| S1 Overview | baseline (section 3) + `load` at 1 s + `log` CALL every 10 s | 1 | 0.82 + 0.13 = 0.95 | 1 | 0.95 | 1 | 0.95 |
| S2 script | 8 DI x 10 + 2 AI x 2 | 84 | 84 x 125 B = 10.5 | 4.5 | 0.56 | 0.5 | 0.06 |
| S3 Console | 1 DI | 10 | 1.25 | 0.1 | 0.01 | 0 | 0 |
| **Total** | | **95** | **12.7** | **5.6** | **1.5** | **1.5** | **1.0** |
| incl. frame overhead (A7) | | | **about 20 kB/s** | | **about 1.9 kB/s** | | **about 1.1 kB/s** |

With `load` at 5 s instead of 1 s, S1 falls from 0.82 to 0.16 kB/s; then C is dominated by nothing. [I]

| If one tab opens a driver view (34-03-01 §5.4, about 40 rows in view) | Subscribed | A: ev/s | A: wire kB/s | A: MB/hour | B: ev/s | B: MB/hour |
|---|---|---|---|---|---|---|
| ONB: 16 DI + 4 AI + 20 channels | 40 | 16 x 10 + 4 x 2 = **168** | 168 x 205 B = **34** | **124** | 8 + 1 = 9 | 9 x 205 B = 1.8 kB/s = **6.6** |
| EXT: 24 DI + 6 AI + channels | 40 | 24 x 5 + 6 x 5 = **150** | 31 | 111 | 30 + 1 = 31 | 6.4 kB/s = 23 (AI noise; dead-band gives about 1) |

[I] CPU on the PLC at A2: S1+S2+S3 = 95 sends/s x 50 us = 4.8 ms/s = **0.5 % of one core**; with the ONB view open 263 sends/s = 1.3 %. At reference scale the api fan-out is not the CPU problem. The cost shows up on (a) the home driver's internal stream (280 ev/s, section 2.1), (b) a phone on mobile data (124 MB/hour for one forgotten driver view), (c) browser repaint (168 cell flashes/s; Pause exists, 34-03-01 §5.3).

### 2.3. Per-address limits that exist and ones that do not

| Mechanism | Limit | Where it stops growth | Where it does not |
|---|---|---|---|
| per session per address: one pending event | 33 §6.3 [V] | only when the buffer is above `highWaterBytes` (1 MiB) | at 205 B per event, 1 MiB is 5,000 events: a healthy client never triggers it |
| `highWaterBytes` / `stallMs` | 1 MiB / 30 s [V 33 §11] | events | **responses** "never replaced and count to the buffer" (33 §6.3): no limit, see R-fanout-008 |
| `maxSubscriptions` | 10,000 per session [V] | one session | x `maxSessions` 64 = 640,000 [I], see R-fanout-010 |
| rate per address / per session | none [GAP] | | R-fanout-002 |
| in-flight requests per session | none [GAP] (only `duplicate-id`, 33 §3) | | R-fanout-009 |

## 3. Per Inspector session: what it holds

Baseline subscriptions of every Inspector tab [V 34 §3, 34-04-01 §2]: `$links` (1), `<driver>:$introspect` of **every linked driver** (12), `$health` of each driver (12, for notifications), `main:config`, `main:instances`, `main:packages` (3), `<system>:load/info/network` (3, Overview) = **31**. Then the rows in view (about 40) and an open device's fields (about 15): about **86** subscriptions on a tab with a driver view. [I]

Is Overview "visible rows only"? [V 34 §3] "Subscribe what is on screen." [V 34-04-01 §2] Overview lists 8 sources, all visible at once: it is a fixed set of about 20, not rows. The conflict is elsewhere: introspection of all drivers and `$health` of all drivers are held for the life of the session, whichever app is open (C-ui-010). Cost is small in events (only changes) but large in the first bytes (section 4).

## 4. Introspection and schema payloads

### 4.1. Size per driver, `form: 'full'`, one language

Formula (09 §4): `devices x 73 B + kinds + groups x 90 B`. [I] Kind sizes: DI 489 B measured; simple channel 200 B; union (AO/AI/DO) 1.0–1.2 kB; a home device type with 12–25 fields incl. `info`, `userLabels`, `battery`, `identify` about 3.5–6 kB; `home:manage` with about 25 methods and form schemas about 15 kB.

| Driver | Devices | Devices B | Kinds B | Groups B | Total |
|---|---|---|---|---|---|
| ONB | 60 | 4.4 kB | 4.5 kB | 12 x 90 = 1.1 kB | **10 kB** |
| EXT | 84 | 6.1 kB | 5 kB | 20 x 90 = 1.8 kB | **13 kB** |
| onewire | 10 | 0.7 kB | 2 kB (kinds + 3 methods) | 10 x 90 = 0.9 kB | **4 kB** |
| dali | 23 | 1.7 kB | 8 kB (gear, group, commissioning, raw bus) | 0.3 kB | **10 kB** |
| home | 120 | 120 x 90 B = 10.8 kB | 12 types x 4 kB + `manage` 15 kB = 63 kB | 0 | **74 kB** |
| heating, ventilation, almanac | | | | | 12 + 8 + 3 = **23 kB** |
| system, modbus raw | | | | | 8 + 3 = **11 kB** |
| main | | | config, instances, packages, `describe`/`PluginDescription` forms | | **25 kB** |
| **All 12 linked drivers** | | | | | **about 170 kB** (range 100–250) |

Per Inspector (re)connect: 170 kB + `main:*` and `$health` reads about 20 kB = **about 190 kB**, no compression (permessage-deflate is not mentioned anywhere in the docs [GAP]). Three sessions: 570 kB. [I]
Raw payloads from drivers hold all languages (`LocalizedText` maps), about 1.15–1.3 x the resolved size [I]; l10n resolves to one language at the edge (32 §1).

### 4.2. When a full payload is sent again

| Trigger | Source | Who gets it | Bytes |
|---|---|---|---|
| connect / reconnect (backoff 1, 2, 5, 10, 30 s) | 34 §3 [V] | that session | 190 kB each time; a flapping Wi-Fi at 5 s = 38 kB/s |
| `setLang` | 32 §3 [V]: client "fetches introspection again ... and every value it shows" | that session | 170 kB + about 86 GETs of 125 B |
| driver restart (new `epoch`) | 05 §6, 29 §7 [V] | every session subscribed | the driver's payload: home 74 kB x 3 sessions = 222 kB |
| gap in `Generation` (coalesced change) | 05 §6 [V] | the session that missed | `change` small, or `full` when more than 16 changes behind (09 §3.10) |
| grants change | F-schema-003 proposes a re-send [I] | that session | up to 170 kB; **only if the set differs**: `syncS` 300 s (30 §4.3) must not trigger it by itself |
| `bindDevice` after attach (DALI discover, remote import) | 09 §3.10 [V] | all | about 150 B per `change`, +kind on first of its kind; 20 gear = 3 kB |

[V] Changes are small by design (09 §4: "never once per device"). The cost is the connect, not the steady state.

### 4.3. Caches

| Cache | Key | Size | Limit | Notes |
|---|---|---|---|---|
| l10n resolved introspection (32 §5) | `(driver, generation, langs)` | 170 kB per language list [I] | `cacheEntries` 64, LRU [V] | `langs` is a client-sent list of up to 8 tags (32 §2): any new list is a new key. 12 drivers x 6 lists = 72 > 64 [I]: thrash. Each bind of a home device replaces the home entry (74 kB resolve). R-fanout-006 |
| acl per-session filtered copy | per session, per `$introspect` push | up to 170 kB each | none [GAP] | transient if cloned and sent; 64 x 170 kB = 11 MB if kept (C-api-018, F-schema-002) |
| acl hierarchy copy (30 §5.3) | one per home driver | about 120 devices x 100 B = 12 kB | `hierarchyRev` | ok |
| api value cache | none [V 29 §6, 33 §6.1] | 0 | | ok: no values are held |

## 5. Per-session memory in api-ws

| Item | Per session, reference | Per session, at the doc's limits | Basis |
|---|---|---|---|
| socket, `ws` state, TLS session | about 64 kB | same | [I]; deflate context would add 100–300 kB [GAP] |
| `Session`, hello, `state.auth` (claims, up to 20 grants x 120 B) | about 4 kB | same | [I] |
| subscription map, about 250 B each | 86 x 250 B = **21 kB** | 10,000 x 250 B = **2.5 MB** | [V] limit 33 §11 |
| pending-event slot per subscribed address (event + slot about 250 B) | 21 kB (mostly empty) | **2.5 MB** | [V] 33 §6.3 |
| in-flight requests, about 300 B each | 10 x 300 B = 3 kB | **no limit** [GAP] | R-fanout-009 |
| output buffer | below 10 kB | events 1 MiB + **responses without limit** | R-fanout-008 |
| upload refs (metadata 1 kB; bytes are temp files) | 0 | 2 refs x 50 MiB on disk or tmpfs [GAP] | R-fanout-011 |
| **Total** | **about 125 kB** | **about 6 MB + unbounded** | |
| x sessions | **3 x 125 kB = 0.4 MB**; 64 x 125 kB = 8 MB | 64 x 6 MB = **384 MB** = 38 % of 1 GB, before responses | [I] |

Shared, per api (not per session): one internal subscription per distinct address, about 300 B each in the api plus about 200 B in the provider, replayed after every link reconnect (05 §7.1). Real addresses about 1,500 = 0.75 MB. If unknown addresses can be subscribed (R-fanout-010) this is unbounded.
Verdict: reference **ok** (0.4 MB for 3 sessions). Limits multiply: **watch**; with no response backpressure and no in-flight cap: **risk**.

## 6. Polling and timers (client side)

| Poller | Interval | Per call, wire | PLC work per call | Per tab | Source |
|---|---|---|---|---|---|
| Logs Follow | 2 s while the app is on screen | 244 B request + empty `LogPage` about 220 B = 0.46 kB per 2 s = **0.23 kB/s** | `acl` + relay + system driver read from a cursor; journal read without `exec` is unresolved (F-DIAG-18) | 0.5 call/s | [V] 34-04-03 §5 |
| Logs, busy | 2 s, `limit` 200 | 200 x 199 B = 40 kB per call = 20 kB/s; above 100 lines/s the client lags (F-DIAG-12) | | | [V] |
| Overview Recent problems | 10 s | 250 B + 5 lines about 1.2 kB = **0.15 kB/s** | **scan until 5 warn lines are found**, see R-fanout-013 | 0.1 call/s | [V] 34-04-01 §5 |
| Overview `load` | scan interval [GAP], 1 s assumed | 816 B per event | none (cached) | 0.8 kB/s | [V] 17 §4 |
| Console `$getCallProgress` | interval [GAP] | | | only for CALLs above 1 s | [V] 34-04-06 §5 |
| ping | 30 s | about 10 B | none | | [V] 33 §11 |
| token renewal | 10 min | | | | [V] 30 §6.2 |

N tabs multiply: 64 Logs tabs = 32 journal reads/s. "While visible" means the app is on screen in the SPA; the docs do not say that a hidden browser tab pauses it (Page Visibility) [GAP]. Verdict: **ok** for 3 tabs; **watch** for forgotten tabs.

## 7. Browser memory (per Inspector tab)

| Item | Typical | Worst by the doc's limits | Basis |
|---|---|---|---|
| Introspection store, 12 drivers, resolved | 170 kB JSON = about **1–1.4 MB** heap (5–8 x) | the same x number of language refetches if old copies are kept | [I] |
| Value store + DOM for a driver view (40–120 rows, about 2 kB per row) | 0.1–0.25 MB | with no virtualization and the "Problems" pill needing all rows (C-ui-008): 120 devices x 12 fields = 1,440 cells, 3 MB | [I] [GAP] virtualization |
| Logs app, 2000 lines (34-04-03 §5) | 2000 x (0.6 kB object + 1 kB DOM row) = **3.2 MB** | 2000 lines with an `err` stack 1.5 kB = **6 MB** | [V] 2000; [I] sizes |
| Console transcript, 500 lines (34-04-06 §5) | 500 x 1 kB = **0.5 MB** | a `GET home:$introspect` line = 74 kB raw frame + 74 kB parsed = 150 kB; x 500 = **75 MB**. A `log` CALL with `limit` 1000 = 200 kB x 2 (raw + parsed) x 500 = **200 MB** | [V] 500, no byte cap (C-ui-037); [I] sizes |
| Console event flood | `SUBSCRIBE ONB:2.unipi.di.*` under policy A: 160 lines/s: the 500 lines turn over every 3 s, 160 row renders/s | | [I] |
| `localStorage` Recent (50 requests), Config draft without auth | payloads of a few kB | payload size has no limit; quota about 5 MB [I]; failure mode not stated [GAP] | [V] 34-04-06 §7 |

Verdict: Inspector app data is small (about 5 MB). Console is **watch** (bytes not capped). Everything else **ok**.

## 8. Findings

### 8.1. Event rate and coalescing

R-fanout-001 | major | 12 §9, 14 §8, 15 §5, 09 §3.6, 33 §6.3; f-read fread-001 | The event rate of the whole system is set by a rule nobody wrote: when does a scan become an event. Policy A (emit on every scan because `polled.readAt` changes) gives about 319 ev/s from 60 polled fields; policy B about 40 ev/s (38 of them AI noise); with a dead-band about 3. A 100x spread, paid in three places: UDS to the home driver (280 ev/s, 35 kB/s), the api fan-out (a driver view = 168 ev/s, 34 kB/s, 124 MB/hour), the browser (168 cell flashes/s). [V] [I] | `fast` = 100 ms [V 14 §8]; `if (raw.ok) cache.updateFromScan(b, raw.result); else cache.markScanFailed(b.id);` (12 §9, no `emit`); section 2.1 | Add to 12 §9 one rule: after a scan of a block, per bound field compare `(value members, stale)` with the last emitted, ignore `readAt`, emit only on a difference; an AI/float field has a definition-level `deadband` (default: one least-significant unit of its encoding). Test: 1,000 identical scans emit 0 events. Same sentence for 16 §7, 28. | Y

R-fanout-002 | major | 33 §6.3, 05 §7.1, 33 §11 | Coalescing is only backpressure. It never limits a rate. A healthy client gets every event the driver emits, at the driver's rate, one frame each. A UI cannot use more than about 4 values/s per cell, and a script that wants them can ask. So a mistake in R-fanout-001 (or a field that emits at 50 Hz, e.g. DALI `traffic`, 18 §8) goes straight to every client. [V] [I] | "ws-kit writes to the socket while its buffer is under `highWaterBytes`; above it, events wait as above" (33 §6.3); limits table has no rate (33 §11) | Add `coalesceMs` to `limits` (default 250, `0` = off, sent in the hello): per session per address, the first event goes out at once, later ones inside the window replace the pending one and go out when the window ends. State once that `traffic` (18) is an exception: not coalesced, or the doc's "every one since" is wrong. | Y

R-fanout-003 | minor | 33 §6.2, 33 §7, 32 §4–5, 30 §5.3, f-schema F-schema-006 | Per-event cost is one frame, one write, and per session: `onPush` (acl: privilege lookup per address; l10n: find the field schema for the tail, then walk the value). F-schema-006 says finding the schema from a tail needs a longest-prefix search over the device list, and values are "resolved per message; nothing is cached" (32 §5). At 263 sends/s (section 2.2) a linear search over 60–120 `DeviceRef`s is 15–30k string compares/s. Not a risk at 0.5–1.3 % CPU, but it grows with sessions x events. [I] | "Values are resolved per message; nothing is cached." (32 §5) | Cheap: (a) index `tail -> FieldEntry` per `(driver, generation)` when the introspection is cached; (b) flag per kind "has text members" so numeric events skip the walk; (c) acl decides at SUBSCRIBE and again only on grants / `hierarchyRev`, not per event; (d) `socket.cork()` per tick so events of one tick share one TLS record. | N

### 8.2. Introspection and schema payloads

R-fanout-004 | major | 34 §3, 34-04-01 §2, 34-04-02 §3.1, C-ui-010 | Every Inspector tab pulls the introspection of all 12 drivers at connect, about 170 kB (190 kB with `main:*`), although Overview needs only `$links`, `$health`, `main:*` and `<system>`; Drivers needs `main:instances`. `home` alone is 74 kB. Three tabs = 570 kB per reconnect round; a flaky link repeats it at every backoff step. [V] [I] | "SUBSCRIBE $links, then `<driver>:$introspect` of each linked driver" (34 §3) | Subscribe `$introspect` of a driver when a view, a form or the Console completion needs it (keep `main`). And/or the SPA keeps the last `Generation` + payload per driver in `sessionStorage` and asks `GET $introspect { since }` on reconnect: the mechanism exists (05 §6, 09 §6) and turns 190 kB into a few hundred bytes when nothing changed. | Y

R-fanout-005 | major | 32 §3, 30 §5.3, f-schema F-schema-003, F-schema-005, 30 §4.3 | Three triggers re-send the full set (`setLang`, a grants change if F-schema-003 is adopted, a driver restart) and none says "only when different". `syncS` is 300 s: if the sync replaces grants every 5 min and a re-send follows, every session gets 170 kB every 5 min for nothing (3 sessions: 1.7 MB/hour; 64: 35 MB/hour). `setLang` re-reads about 86 values as well. [I] | "the session's grants are replaced" (30 §5.3); "l10n does not push it" (32 §3) | Rule: acl re-sends a `$introspect` only when the session's effective grant set (not the object) changed; for `setLang`, l10n pushes the resolved `full` itself (the cache already holds it) instead of the client re-fetching 12. | N

R-fanout-006 | minor | 32 §2, §5 | l10n cache key is `(driver, generation, langs)` with `langs` copied from the client hello (up to 8 tags, any order). Two clients with `["cs","en"]` and `["en","cs"]` or `["cs-CZ","cs"]` make two keys. 12 drivers x more than 5 lists exceeds `cacheEntries` 64 and the LRU re-resolves 10–74 kB per connect. Reference: 12 entries, fine. [V] [I] | "One resolved introspection per `(driver, generation, langs)`" (32 §5) | Key by the effective language set after resolution: reduce the list to the languages the installed modules actually have, plus `en` (usually 2–3 keys); clamp to 3 tags. | N

R-fanout-007 | minor | 33 §3, 33 §12, no doc | No decision on `permessage-deflate`. Introspection and log pages are text JSON and would shrink about 8–10 x [I]; the price is 100–300 kB per socket and CPU per event. For a LAN PLC "off" is right, but then R-fanout-004 is the only protection of a slow link. [GAP] | none | One line in 33 §8: "no WS compression; clients on slow links use `since`". | N

### 8.3. Limits that multiply or are missing

R-fanout-008 | major | 33 §6.3, 33 §11 | Only events obey `highWaterBytes`. "Responses are never replaced and count to the buffer", and nothing stops reading requests when the buffer is full. A client that sends `GET home:$introspect` (74 kB answer) and never reads, grows the server buffer for `stallMs` = 30 s before 4429. At an assumed 500 answers/s [GAP] that is 37 MB/s x 30 s = **1.1 GB** > 1 GB RAM (A1) from one authenticated session; `maxMessageBytes` limits only what the client sends. [V] [I] | "Responses are never replaced and count to the buffer." (33 §6.3); "`maxMessageBytes` limits what the client sends. What the api sends is not limited" (33 §3) | Above `highWaterBytes` ws-kit stops reading from that socket (TCP pushes back) until the buffer drains, and closes 4429 after `stallMs` 10 s. One sentence and a test in 33 §13: "a client that sends 10,000 `GET $introspect` and reads nothing is closed before the buffer passes 2 x `highWaterBytes`". Hand to `s-edge`. | Y

R-fanout-009 | major | 33 §3, 33 §5, 33 §11, 29 §3 | No limit on requests in flight per session and no request rate. A deadline can be 600,000 ms. 10 min x any count of calls: each holds a pending entry and a timer in the api and a handler in the driver (about 400 B [I]). A 1 MiB message can carry 10,000 small requests; 100 MB of traffic (seconds on a LAN) gives 10^6 entries, **400 MB**. `duplicate-id` only checks the id. [GAP] | limits table without in-flight (33 §11); `maxTimeoutMs` 600,000 | Add `maxInFlight` (default 64) to `Limits`, answer `{ kind: 'ws', code: 'too-many-requests' }` above it; optional token bucket per session for requests (e.g. 100/s). | Y

R-fanout-010 | major | 33 §6.1, 33 §11, 05 §7.1, f-read fread-009, fread-017 | `maxSubscriptions` x `maxSessions` = 10,000 x 64 = 640,000 [I]. Real subscribable addresses are about 1,500. The docs do not say whether a SUBSCRIBE of a literal address that is not in the introspection is refused: 05 §7.1 says a literal one is resolved "completely on its own" by the messaging layer, while 05 §4 says resolution needs the endpoint table. If accepted: 640,000 internal subscriptions x 500 B = 320 MB, and after a driver restart the want-list replays all of them (05 §7.1). Whether a wildcard counts as 1 or as its expansion is also open. [GAP] | "At most `maxSubscriptions` per session." (33 §6.1); fread-009 | State: SUBSCRIBE of an address the introspection does not list answers `unknown-address`; a wildcard counts as the addresses it matches; default `maxSubscriptions` 2,000 (the Inspector uses about 90); add `maxInternalSubscriptions` for the api (default 5,000). | Y

R-fanout-011 | major | 33 §9, 33 §11, 30 §5.3, C-api-020, f-plugin F-plugin-006, b-msg-018 | Uploads: no total cap, no owner for the directory, no read timeout, and any open session may ask for a ref (`$upload` needs only an open session [V 30 §5.3]). 64 sessions x 2 refs x 50 MiB = **6.25 GiB** (disk 8 GB per research/02 §2; if "runtime dir" is tmpfs, RAM is 1 GB: eaten after 20 refs). A real tarball is about 5 MB (the 4.8 MB example in 03 / 33 §9). Then the bytes cross as base64 JSON (b-msg-018): 50 MiB -> Buffer 50 + base64 string 67 + envelope string 67 + write buffer 67 = **about 250 MB transient in the api**, again in `main` (67 + 67 + 67 + 50), once for inspect and once for install: a peak near **500 MB of 1 GB** [I]. [V] [I] | "`upload.maxBytes` 50 MiB, `maxRefs` 2" (33 §9); "No global cap" (C-api-020) | `upload.maxBytes` default 16 MiB; `upload.maxTotalBytes` 64 MiB across the api; `maxRefs` 1; `$upload` needs `administer` (as `installPackage`); read timeout 60 s for the POST body; name the directory (disk, not tmpfs); `main` reads the file by path, not as a message (b-msg-018 alternative). | Y

R-fanout-012 | major | 34 §5, 10 §8, 33 §7, b-persist P-09, f-auth F-012 | User data has no key count and no total per user, and `kv` keeps all of it resident with no eviction (10 §8). A `view`-level user (any session; `$ext.inspector.user.*` write needs `view`) can SET distinct keys of 64 KiB. At 1,000 SET/s [I, LAN loop] that is 64 MB/s into the RAM mirror and into SQLite (flash wear: `r-storage`); the 1 GB RAM is gone in about 15 s. Each SET is also published to that user's other sessions as a 64 KiB frame. The Inspector itself needs about 10 keys (menu, `settings.*`, `app.config.draft`, per-instance data). [V] [I] | "A value is any `Value`, at most 64 KiB; keys match `[a-z0-9._-]{1,64}`." (34 §5) | Limits in 34 §5: per key 32 KiB, per user 64 keys and 256 KiB total, for all users 4 MiB; `too-large` / `too-many-keys` errors; a SET rate limit (R-fanout-009). Hand to `s-edge`, `r-storage`. | Y

### 8.4. Polling and log cost

R-fanout-013 | major | 34-04-01 §5, 17 §7, f-diag F-DIAG-18 | Overview asks `log { source: 'kapsle', limit: 5, minLevel: 'warn' }` every 10 s. [V 17 §7] "Filters apply in the driver, so a page of 200 warnings is 200 warnings, however many info lines lie between". So on a **healthy** PLC (no warnings) the driver must read backward through the whole retained log looking for 5 warnings and finds none. Cost is proportional to the retained log, which no doc bounds (rotation is `logrotate`'s job, 07 §3; journal size not set [GAP]). Example: 50 MB retained at 200 B/line = **250,000 lines parsed every 10 s** per open Overview, more per tab. A system driver stalled in a scan also delays `load` events. [V] [I] | "`log { source: 'kapsle', limit: 5, minLevel: 'warn' }`, refreshed every 10 s" (34-04-01 §5); "Filters apply in the driver" (17 §7) | (a) `LogQuery.maxScan` (lines or bytes, default 20,000 lines), answer carries `exhausted: false` when it stopped early; (b) Overview asks once, then uses `since: cursor` and keeps its last 5 problems itself, so every later call reads only new bytes; (c) system driver memoises a `since` answer for 1 s so N tabs make one read. | Y

R-fanout-014 | minor | 34-04-03 §5, 34-04-01 §5, 33 §11 | Logs Follow is a 2 s poll per tab, Overview 10 s. Call cost is small (0.23 kB/s) but grows per tab and per hook chain; "while visible" is not defined as Page Visibility (hidden browser tabs may keep polling; 64 forgotten Logs tabs = 32 journal reads/s). [GAP] | "The app polls only while it is on screen; leaving it stops." (34-04-03 §5) | Say: "while the app is on screen **and** `document.visibilityState` is `visible`"; one call in flight per poller, next starts `interval` after the last answer (C-ui-020). | N

### 8.5. Browser

R-fanout-015 | minor | 34-04-06 §5, C-ui-037 | Console transcript is capped by lines (500) not bytes. One line holds the whole payload or body and the raw frame (for Raw wire and Export). Worst: 500 x 150 kB = 75 MB (`GET home:$introspect`); 500 x 400 kB = 200 MB (`log` with `limit` 1000). A phone tab dies at that size [I]. Under policy A a pattern subscription also re-renders 160 rows/s. [V] [I] | "Limit: 500 lines, the oldest dropped" (34-04-06 §5) | Also 8 MiB of retained text in total: drop the oldest lines until under it; store raw frame only, derive the summary; render events in one `requestAnimationFrame` batch; Pause holds at most 500 events and shows a drop count. | N

R-fanout-016 | minor | 34-03-01 §5.3–5.4, 34 §3, f-read fread-016, C-ui-008 | "Only rows in view" vs badge and pills "Problems"/"Changed" that need every row of the driver. If the badge is fixed by subscribing the whole open driver: ONB 60 devices, EXT 84, home 120 x 10 fields = 1,200. Cost is policy-dependent: under B it is a few ev/s and about 100 addresses; under A it adds nothing new for ONB/EXT (the DI are already in view) but 1,200 home subscriptions are a 15 kB state per tab. Fine either way once R-fanout-001 is settled. [I] | "Only what is on screen is subscribed" (34-03-01 §5.4) | Decide with fread-016: subscribe all devices of the open driver, except drivers above 200 devices (home), where badges use `$health`. | N

R-fanout-017 | minor | 34-04-01 §2, 17 §4 | `<system>:load` is the one subscription that changes on every scan (loadavg, meminfo) and its interval is unwritten. At 1 s: one 816 B event per second per Overview tab (0.8 kB/s, 2.9 MB/hour), the largest steady stream of the idle reference deployment. Overview shows percentages and meters that need no more than one value every 5 s. [GAP] | "refreshed by an ordinary `scheduleRepeating` scan" (17 §4) | Write `load.intervalMs` (default 5,000) in 17 §4; emit only on change of the rounded values. | N

## 9. Verdict table

| Item | Cost, reference deployment | Grows with | Doc limit | Verdict | Cheap remedy |
|---|---|---|---|---|---|
| Event rate, Modbus-backed fields | 319 ev/s (A) vs 40 (B) | polled fields x rate | none | **risk** | R-fanout-001 rule + dead-band |
| Rate limit to clients | no cap | sessions x events | none (coalescing only above 1 MiB) | **watch** | `coalesceMs` 250 (R-fanout-002) |
| api fan-out CPU, 3 sessions | 95 sends/s = 0.5 % of a core [A2] | sessions x events | | ok | cork, index (R-fanout-003) |
| Wire, 3 sessions | 20 kB/s (A), 1.9 kB/s (B) | | | ok on LAN; **watch** on mobile (124 MB/h per open driver view under A) | R-fanout-001/-002 |
| Introspection at connect | 190 kB per tab | drivers, devices, tabs, reconnects | none ("an introspection can be larger", 33 §3) | **watch** | lazy + `since` (R-fanout-004) |
| Re-sends (lang, grants, restart) | 170 kB each | sessions x triggers | none | watch | R-fanout-005 |
| l10n cache | up to 64 x 170 kB = 11 MB [I] | distinct lang lists | `cacheEntries` 64 | ok / thrash risk low | R-fanout-006 |
| Session memory, reference | 125 kB x 3 | sessions | `maxSessions` 64 | ok | |
| Session memory, doc limits | 6 MB x 64 = 384 MB | limits multiply | 10,000 x 64 | **risk** | R-fanout-010 |
| Response buffer | unbounded | requests x answer size | `stallMs` 30 s | **risk** | R-fanout-008 |
| In-flight requests | unbounded | requests | none | **risk** | R-fanout-009 |
| Uploads | 6.25 GiB worst; 500 MB RAM peak | refs x sessions | 50 MiB x 2 | **risk** | R-fanout-011 |
| User data | unbounded | keys x users | 64 KiB per value | **risk** | R-fanout-012 |
| Logs Follow 2 s | 0.23 kB/s per tab | tabs | none | ok | R-fanout-014 |
| Overview log every 10 s | scan of the retained log | log size | none | **risk** | R-fanout-013 |
| Browser: Logs 2000 lines | 3–6 MB | | 2000 [V] | ok | |
| Browser: Console 500 lines | 0.5 MB; worst 75–200 MB | payload size | 500 [V] | watch | R-fanout-015 |
| Browser: introspection | 1–1.4 MB | | | ok | |

## 10. Hand-offs

- `s-edge`: R-fanout-008, -009, -010, -011, -012 and F-015 (pre-auth sockets count in `maxSessions`: 64 sockets held 10 s each; a new batch every 10 s keeps the slots full, so real users get 503; separate pre-auth budget of about 8 and per-IP limit).
- `r-storage`: R-fanout-012 (SET rate to SQLite), journal retention for R-fanout-013.
- `r-process`: bytes across the link (R-fanout-011), UDS stream of 280 ev/s to the home worker (section 2.1).
- `r-home`: the home driver's internal subscriptions are the main consumer of events; policy A vs B decides its load.
- `r-bus`: none from here; the rule in R-fanout-001 does not change bus traffic.

## 11. Checked and consistent

- Event is a snapshot, per address one pending event per subscriber, newer replaces: 05 §7.1 = 33 §6.3. Memory per session for pending events is bounded by subscriptions, not by event rate.
- The api holds no value cache (29 §6, 33 §6.1): no memory grows with values or time.
- One internal subscription per address for the whole api, last session out unsubscribes (33 §6.1): internal stream does not grow with the number of sessions (only the api's sends do).
- Introspection payload design (09 §4): kinds once per payload, `change` small, `since` log of 16: steady-state cost is small; only the connect and re-send moments cost bytes.
- Server hello sends only the 4 limits clients need; `highWaterBytes`, `stallMs`, `maxSessions` stay server side (33 §2 = 33 §11).
- Logs: the cursor protocol (`since`, `before`, `cursor-invalid`) makes Follow read only new lines, and "at most 2000 lines" with drop-oldest bounds the app (34-04-03 §5 = 17 §7).
- Overview shows state only and reads a fixed set of about 20 sources (34-04-01 §2): it does not scale with devices.
- Log write path is `logrotate`/journald, not the api; the api never writes logs per event.
- No per-event disk write anywhere in the fan-out path (user data only on SET).
