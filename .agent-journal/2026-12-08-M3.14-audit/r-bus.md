# r-bus — per-bus time budget (wave 3, resources)

Scope: Modbus internal RS-485, external RS-485, Modbus TCP to `unipitcp`, 1-Wire, DALI, ISM8, MIM `gapMs`, heating relay counters, CPU of polling loops. Inputs: `w1-bus`, `w1-base`, `w1-hdrv`, `b-time`, `b-config`, `f-read`, `f-home`, `f-diag`; docs 11, 12, 14, 15, 16, 17, 18, 21-01, 24, 25, 26, 28, libs/01; research/08 as the time base. Every number is tagged [V] doc, [I] my estimate, [GAP] unknown. Ids of earlier findings are cited, not re-derived.

## 1. Assumptions

| # | Assumption | Tag | Source |
|---|---|---|---|
| A1 | Modbus RTU 19200 baud 8N1: 10 bits/char, char = 0.5208 ms, t3.5 = 2.005 ms | [V] | research/08 §1–2 (default baud) |
| A2 | Transaction = (8 + 5 + 2N) chars × 0.5208 ms + 2.005 ms; write FC5/FC6 = 16 chars + t3.5 = 10.3 ms | [V formula], [I] FC5 | research/08 §1 |
| A3 | Internal bus: 3 × xS11 (12 DI, 13 RO), 19200 8N1. Blocks as the research example: `io` 3 regs fast, `counters` 24 regs slow. No shipped definition exists in `packages/hw-definitions` (only `src/index.ts`), so the layout is the research one | [I] | research/13 §3 example; research/08 §5 |
| A4 | Rates: ext `{fast 200, slow 5000}`; onboard `{fast 100, medium 500, slow 5000}` | [V] | 15 §5; 14 §8 |
| A5 | Onboard = Patron M527: section 1 has 4 DI, 4 DO, 4 counters; section 2 has 4 DI, 5 RO, 4 counters. Three blocks per section (fast/medium/slow), medium = ~10 AI regs | [V] counts, [I] blocks | `modbus-reg-map/patron/Patron_M527/*.csv` |
| A6 | External line (owned by `modbus` raw relay driver, `ventilation` goes through `modbus-relay`): `/dev/ttyNS1` 9600 8O1 (11 bits/char, 1.1458 ms, t3.5 = 4.01 ms). Device 1 = AirGENIO (28). Device 2 = a generic 10-register reader every 2 s (like the DYP case, 15 §8) | [I] for device 2 and line owner; [V] for 9600 8O1 | 28 §2 yaml; 15 §8 |
| A7 | AirGENIO blocks: `status` FC4 50 regs and `control` FC3 17 regs every `pollMs` 5000; `service` 45 + 32 regs every 60 s; `gapMs` 50 after each request | [V] | 28 §3 |
| A8 | DALI: bit 833 µs (1200 bps). Forward frame 19 bits = 15.8 ms; backward 11 bits = 9.2 ms; min gap after a frame 22 TE = 9.2 ms; settling 3–9 ms. This is protocol knowledge (IEC 62386-102), not a doc number. Foxtron serial at 19200 is faster than the bus and not the limit | [I] | 18 §10 gives only "~1200 bps" [V] |
| A9 | DALI bus: 20 gear, 4 groups, 5 lights with DALI templates. `status` poll interval is not in the docs; I use 5 min | [GAP] interval | 18 §10; C-bus-059 |
| A10 | Per-transaction software cost < 1 ms is a target, not a measurement | [V target] | research/08 §6 |
| A11 | Modbus `timeoutMs`, retry count and breaker thresholds are not in the docs. For the dead-unit case I use timeout 1000 ms, 2 retries (reads only) as an example | [GAP], example [I] | C-base-022 |
| A12 | 1-Wire: 10 DS18B20 behind `owserver`; conversion up to 750 ms (datasheet) | [I] | 16 §7 gives none; C-bus-008 |
| A13 | Heating: 12 relays on the 3 extensions, ≤ 40 switches/day each | [I] count, [V] limit | 26 §2, §5.2 |
| A14 | Scheduler: one `scheduler.every(rate, fn)` per block per unit; all start when the handshake succeeds | [V] | 12 §9 |

## 2. Modbus internal RS-485 (3 × xS11, 19200 8N1)

| Item | Arithmetic | Cost | Tag |
|---|---|---|---|
| `io` block, 3 regs | (13 + 6) = 19 chars × 0.5208 = 9.90 ms + 2.005 | 11.9 ms | [I] on A3 |
| `counters` block, 24 regs | (13 + 48) = 61 chars × 0.5208 = 31.77 + 2.005 | 33.8 ms | [I] |
| One unit, load | 11.9 × 5/s + 33.8 × 0.2/s = 59.5 + 6.8 ms/s | 66.3 ms/s = 6.6 % | [I] |
| Three units, load | 3 × 66.3 | 198.8 ms/s = **19.9 %** | [I] |
| Transactions per second | 3 × (5 + 0.2) | 15.6 tps | [I] |
| Cycle time as 15 §5 defines it (every block once) | 3 × (11.9 + 33.8) | 137 ms | [I] |
| Rule "cycle < 25 % of shortest MWD" | 25 % × 2500 ms = 625 ms; 137 < 625 | passes (22 %) | [V] rule 15 §5 / research/08 §6 |
| Worst burst (all fast + all slow due in one tick, every 5 s) | 3 × 11.9 + 3 × 33.8 | 137 ms for the last unit | [I] |
| Relay write | 16 chars × 0.5208 + 2.005 | 10.3 ms each | [I] |
| "All 13 relays of one xS11 off" as 13 × FC5 | 13 × 10.3 | 134 ms; 3 units = 0.40 s | [I] |
| Same as one FC15 (11 + 8 = 19 chars) | 19 × 0.5208 + 2.005 | 11.9 ms | [I] |

Sensitivities (same 3 units):

| Variant | Cost | Verdict |
|---|---|---|
| Counters moved into the 200 ms block (two requests) | 3 × (11.9 + 33.8) / 0.2 s = 685 ms/s = **68.6 %** | risk; 15 §5 check still passes (137 ms) |
| Counters merged into one 27-reg block at 200 ms | 3 × 36.9 / 0.2 = 553 ms/s = 55 % | still too high |
| Baud 38400 (research/08 §3) | io 5.7 ms, counters ≈ 16.9 ms: ≈ 10 % | ok |
| 8 xS11 on the line (research/08 §4 case) | 8 × 66.3 = 530 ms/s = 53 % | watch; 15 §5 check passes (366 ms < 625) |

`rates` has no minimum (B-config-022: `Record<string, number>` in 15, `uint32` min 1 in 14). Any value works, including `slow: 200`.

Verdict: **ok** for the reference at 19.9 %. The design does not protect against a wrong rate (see R-bus-002) or a dead unit (R-bus-001).

## 3. Onboard (Modbus TCP to `unipitcp`, loopback)

| Item | Arithmetic | Cost | Tag |
|---|---|---|---|
| Transactions per section | fast 10/s + medium 2/s + slow 0.2/s | 12.2 tps | [I] on A5 |
| Two sections | 2 × 12.2 | 24.4 tps | [I] |
| Wire time | loopback "sub-millisecond", no bit time | < 1 ms each | [V] research/08 §4 |
| Bus load | 24.4 × ≤ 1 ms | ≤ 2.4 % of one core | [I] |
| `unipitcp` SPI latency behind the socket | not measured in any doc | | [GAP] |
| More than one TCP client on `unipitcp` | "genuinely unverified" | | [V] 14 §9 |

research/08 §4 says internal sections and RS-485 "should never share a scheduler or a latency budget"; 14 and 15 are separate instances with separate transports, so they do not. **ok**. The unverified single-client question is not a time question; it is a hand-off to M3.15 / hardware.

## 4. Modbus external RS-485 (9600 8O1, shared through the raw relay driver)

| Item | Arithmetic | Cost | Tag |
|---|---|---|---|
| char / t3.5 at 9600 8O1 | 11/9600 = 1.146 ms; 3.5 × 11 / 9600 | 4.01 ms | [I] |
| AirGENIO `status` (50 regs) | (8 + 105) = 113 chars × 1.146 = 129.5 ms + `gapMs` 50 | 179.5 ms / 5 s | [I] on 28 §3 |
| AirGENIO `control` (17 regs) | (8 + 39) = 47 chars × 1.146 = 53.9 ms + 50 | 103.9 ms / 5 s | [I] |
| AirGENIO `service` 45 + 32 regs | (118.0 + 50) + (88.2 + 50) = 306 ms | per 60 s | [I] |
| AirGENIO load | 283.4 ms/5 s + 306 ms/60 s | 56.7 + 5.1 = 61.8 ms/s = 6.2 % | [I] |
| Device 2, 10 regs every 2 s | 33 chars × 1.146 = 37.8 + 4.0 = 41.8 ms / 2 s | 2.1 % | [I] |
| Line total | 6.2 + 2.1 | **8.3 %** | [I] |
| Relay hop (`modbus-relay` CALL) | one messaging round trip per transaction, ~0.2 ms | 1 % of the 17 ms transaction | [V] research/08 §1 for loopback |
| A write behind an AirGENIO `status` request | waits ≤ 179.5 ms | | [I] |

`gapMs` 50 is idle time on a shared line: nothing else uses it unless another consumer queues behind the raw relay mutex. Verdict **ok**. C-base-082 stays open: the 15 §5 cycle check counts only the units the owning driver knows. On a relayed line the real load is the sum of all consumers (here 28 + device 2) and no one computes it.

## 5. MIM-B19N and `gapMs` (not in the reference deployment; sensitivity case)

Line 9600, 11 bits/char (t3.5 ≈ 4 ms [V 25 §4], so ≈ 9600). Blocks per 25 §4.

| Block | Arithmetic | Cost | Tag |
|---|---|---|---|
| Indoor unit, 32 regs | 77 chars × 1.146 = 88.2 ms (+ 50 gap) | 138 ms; doc says 0.09 s | [I]; [V] 25 §4 |
| Extras, 5 regs | 23 chars = 26.4 ms (+ 50) | 76 ms; doc says 0.03 s | [I]; [V] |
| Module 3 regs + outdoor 5 regs | 21.8 + 26.4 (+ 100) | 148 ms / 30 s | [I] |
| One flat, 6 units, per 10 s | units 6 × 138.2 = 829 ms; extras 6 × 76.4 / 3 = 153 ms; module+outdoor 148 / 3 = 49 ms; sum 1031 ms | 1.03 s (10 %) | [I]; doc "≈ 1 s" |
| House, 3 flats, 18 units, gaps counted | 3 × 1.03 | 3.1 s / 10 s = 31 % | [I]; doc "3–4 s" |
| House, wire time only (gaps overlapped by other MIMs) | 18 × 88.2 + 18 × 26.4 / 3 + 3 × 48.2 / 3 | 1.79 s / 10 s = 18 % | [I] |
| Minimum `gapMs` | 10 ms (fatal below) | | [V] 25 §2 |

Notes:
- `gapMs` is per MIM, "requests to different MIMs may interleave" (25 §4). With one MIM per flat the gap idles the line only if no other flat has a request queued. So the real load is between 18 % and 31 % of the line, not 31 %.
- Stale after 3 periods = 30 s (25 §4) against a worst round of ~4 s: fine.
- A SET "goes next" only inside one instance (C-hdrv-027). The raw relay mutex is FIFO (11 §2), so behind three flats a write waits ≤ 3 in-flight requests ≈ 0.4 s [I].

Verdict: **ok** for one flat, **watch** for the full house (31 % on a 9600 line, no budget check exists in 25; the 15 §5 check does not apply because 25 is not the extension driver).

## 6. 1-Wire (10 DS18B20 via `owserver`)

| Item | Arithmetic | Cost | Tag |
|---|---|---|---|
| Default scan | `scan.intervalMs` 60 000, `overrunPolicy: 'skip'` | 1 pass/min | [V] 16 §7 |
| Sequential uncached reads | 10 × (750 conversion + ~50 read) | ≈ 8 s of bus time per pass = 13 % at 60 s | [I] on A12 |
| One `simultaneous` convert + 10 cached reads | 750 ms + 10 × ~10 ms | ≈ 0.85 s = 1.4 % | [I] |
| owserver cache | default 15 s (stated in C-bus-008); a cached read returns a value up to 15 s old but stamps `readAt` = now | `readAt` lies up to 15 s | [I] C-bus-008 |
| `intervalMs` min 1 | 1 s scan with sequential uncached reads: 8 s > 1 s | auto-throttle must act every tick; formula missing | [V] 16 §2, §7; C-bus-008 |
| Discovery `dir` every 60 s | ROM search ≈ 13 ms per device | ≈ 0.15 s per minute | [I] |
| CPU | 10 TCP loopback requests per pass | negligible | [I] |
| Events | on change only (16 §7); a DS18B20 moves in 0.0625 K steps | ≤ 10/min | [V] rule, [I] rate |

Verdict: **watch**. The cost is fine at 60 s. The two risks are the missing throttle formula (C-bus-008) and `readAt` that is not the sensor's time. No other bus shares the 1-Wire master, so it cannot starve Modbus.

## 7. DALI (1 bus, 20 gear; the main hand-off)

Frame times [I, A8]:

| Operation | Frames | Bus time |
|---|---|---|
| `dapc` / `off` (instant) | 1 forward | 15.8 + 9.2 = **25 ms** |
| Instant nonzero `SET` = `enableDapcSequence` + `dapc` | 2 | 50 ms [V] sequence, 18 §9.2 |
| `sendTwice` command (store, group add) | 2 forward | 50 ms |
| Config field write = `setDtr` + `storeDtrAs…` ×2 | 1 + 2 | 25 + 50 = 75 ms |
| `queryStatus` | forward + settle + backward + gap | ≈ 40 ms |

| Load case | Arithmetic | Load | Tag |
|---|---|---|---|
| One gear `up()`/`down()` loop (200 ms) | 25 / 200 | 12.5 % | [V] 200 ms, 18 §9.3; [I] |
| Break-even: gears each in an `up()` loop | 200 / 25 | **8 gears = 100 %** | [I] |
| Group `up()` (one frame to the group) | 25 / 200 | 12.5 % for any number of members | [I] |
| One ramping light via 21-01 §3.4 (`instant` write every 200 ms) | 50 / 200 | **25 %** | [V] 21-01 §3.4; [I] |
| Tunable-white light (2 gear, both written) | 100 / 200 | **50 %** | [V] 21-01 §3.6; [I] |
| 4 ramping lights | 4 × 25 % | 100 % | [I] |
| 20 gear ramping together (one scene) | 20 × 25 % | **500 %**; the queue grows 4× faster than the bus drains | [I] |
| `status` poll, full round | 20 × 40 ms | 0.8 s; at 5 min = 0.27 % | [I]; interval [GAP] |
| Startup re-push, per gear | intensity 25–50 + 6 config fields × 75 + 2 groups × 50 | ≈ 0.6 s | [I]; fields per 18 §9.1, §10.1 |
| Startup re-push, 20 gear | 20 × 0.6 | **12–13 s** | [I] |
| Startup re-push, 64 gear (C-bus-040 case) | 64 × 0.6 | **38–42 s** | [I] |
| Traffic tap events at 100 % bus | 1 / 25 ms | ≤ 40 events/s (`traffic` is `subscribe: true`) | [V] 18 §8; [I] |

Findings:

- `send` has no queue, priority or backlog limit (C-bus-040, blocker). With the numbers above the problem is concrete: 5 ramping lights saturate the bus; a plain `SET` on another light then waits behind the ramp frames; the status poll can put 20 frames in front of a switch press.
- 21-01 §3.4 builds every timed transition from `instant` writes every 200 ms. The gear can fade by itself (`fadeTime`, 18 §9.1), which is 1 frame (25 ms) for a 3 s fade; the ramp is 15 ticks × 50 ms = 750 ms of bus time, 30× more.
- Startup re-push (C-bus-045) is the worst single bus occupation in the system, and it runs in the start path with no priority and, per C-bus-047, for fields that may have no stored value.
- C-bus-044: if `intensity` is persisted on each change, a 5 Hz loop is 5 KV writes/s. The flash wear is `r-storage`'s; the bus-side cause is here.

Verdict: **risk**.

## 8. ISM8 (Wolf ISM8i, TCP server in the PLC)

| Item | Value | Tag |
|---|---|---|
| Direction | ISM8i connects to the PLC; the ISM pushes datapoint changes. No poll | [V] 24 §1; libs/01 §5 |
| Frame size | 16 B header + (4 + len) per item; ~22 B per update | [V] libs/01 §2 (item walk), [I] size |
| Traffic | 100 datapoints × 1 change / 30 s ≈ 70 B/s | [I] |
| `readAll` | once, only when no value arrives in 60 s after connect; never periodic (periodic read-all reset the ISM) | [V] libs/01 §5.2 |
| Fill time after `readAll` | "about 2 min" for a configured plant (the ISM is the limit) | [V] 24 §7 |
| Keepalive DP 767 | close after 120 s without it. Interval of 767 itself not stated | [V]; interval [GAP] |
| Write limits | `writeMinIntervalMs` 60 000 per datapoint; `maxWritesPerDay` 48 per datapoint | [V] 24 §2 |
| EEPROM life at the limit | 48 × 365 = 17 520/yr; 100 000 / 17 520 = 5.7 years | [V] 24 §5.2 arithmetic checks |
| Bus behind the ISM (ISM ↔ BM-2) | not in docs | [GAP] |

The limits are per datapoint. Five circuits × `setpointCorrection` is 5 × 48 = 240 writes/day at worst, and each datapoint wears its own EEPROM cell [I]. The risk is C-hdrv-030: 26 retries "at the next difference" with no interval until the budget is gone, and every ISM reconnect (DP 53 flaps) is a new difference. That burns the 48/day in minutes, not the bus. Verdict **ok** for bus time; **watch** for write budget (needs "at most one write per datapoint per N min per desired value", already proposed in C-hdrv-030).

## 9. Heating relay counters

| Item | Arithmetic | Cost | Tag |
|---|---|---|---|
| Relay writes | 12 relays × ≤ 40 switches/day × 10.3 ms (extension) | ≤ 4.9 s/day on RS-485 | [I] |
| Staggered period starts | offset = period × index / count | no bursts | [V] 26 §5.2 |
| Counter saves to KV | `switchesTotal` every 10 min and on stop: 144 writes/day | `r-storage` | [V] 26 §5.4 |
| `switchesToday`/`switchesTotal` events | `subscribe: true`; one per switch | ≈ 480/day | [V], [I] |
| Wear | 40/day × 150 days = 6 000/season; 100 000 after 16 years | [V] 26 §5.2 table | |
| Who is counted | only this driver's switches. A rule or the Inspector writing the same relay is "set back and counted" (26 §5.4) but a write that lands between `SET`s is not seen by 26 | [I] | |

Verdict: **ok**; bus time is negligible. The counter's flash cost goes to `r-storage`.

## 10. CPU of polling loops (reference deployment)

| Loop | Rate | tps | Tag |
|---|---|---|---|
| Onboard 2 sections × 3 blocks | 10 + 2 + 0.2 per section | 24.4 | [I] |
| Extension 3 units × 2 blocks | 5 + 0.2 | 15.6 | [I] |
| AirGENIO | 2/5 s + 2/60 s | 0.43 | [I] |
| Device 2 | 1/2 s | 0.5 | [I] |
| 1-Wire | 10 + 1 per 60 s | 0.2 | [I] |
| DALI status | 20 per 300 s | 0.07 | [I] |
| `system` `load`/`network` | interval not stated | 0.1–1 | [GAP] C-bus-022 |
| Total | | ≈ 41 tps | |

At the research/08 §6 ceiling (< 1 ms per transaction) that is ≤ 4 % of one core [I]; the same target says event-loop lag < 5 ms p99. About 20 timers exist. The cost that matters is not the loops but the events they emit (R-bus-004).

## 11. Findings

### 11.1. Dead unit and timeouts

R-bus-001 | risk | 11 §2 (mutex, retry), 12 §9, 15 §5, §9; C-base-022, C-base-045, f-diag | A unit that dies after its handshake keeps its scan loops; each failing request holds the line mutex for `timeoutMs × (1 + retries)`; thresholds for the breaker, the handshake retry interval and the default `timeoutMs` are not in any doc [V mutex, GAP numbers] | Example A11: 1000 ms × 3 = 3 s of dead line per request, against 11.9 ms for a healthy `io` block (250×) and against the 2500 ms MWD (15 §5). In that time all 3 healthy units' fast blocks are skipped (`'skip'`), relays on other units do not switch, button polls are lost (the 5 s counter block is also stalled, so replay is late too). 15 §9 only covers a unit that never handshook ("a degraded unit consumes no cycle-time budget") | Put the numbers in 11 §4: unit timeout = `5 × nominal transaction + 50 ms` (≈ 110 ms for xS11 at 19200); no retry when the unit's breaker is `degraded`; open after 2 failures; probe from `offline` every 5 s with one `io`-sized read, never a full block; handshake retry uses the same probe | decision? Y

R-bus-002 | watch | 15 §5, research/08 §4, §6; C-base-082, C-base-083 | The cycle check measures the sum of every block once (137 ms) against 25 % of MWD (625 ms). That is a latency figure, not a load figure. Load is Σ cost / period (19.9 % in the reference; 68.6 % if counters go fast) and the check passes in both cases [I]. It also misses writes, retries, and other consumers of a relayed line [V C-base-082] | 137 ms vs 625 ms passes; 685 ms/s load; 8 xS11 = 53 % passes | Check both: `cycle < 25 % × MWD` and `load < 50 %`; report load per bus in `$health` or log; for a relayed line the raw relay driver reports the sum | decision? N

R-bus-003 | minor | 12 §9, 15 §5, 21-03 | All loops with the same period are phase-locked and start together after the handshake: every 5 s the three counter blocks follow the three `io` blocks, and the last unit's `io` is read 137 ms late; `readAt` jitter is up to 137 ms against "thresholds accurate to one poll" (200 ms) in 21-03 [V, I] | Burst 137 ms of 5 s ticks; 21-03 keeps timers ≈ 10× poll | Give each block a start offset (`index × period / count`, as 26 §5.2 does for relays); counters never on a tick shared with `io` | decision? N

R-bus-004 | risk | 12 §9, f-read fread-001, f-home F-home-003, 21-03 | Hand-off from f-read: if `emit` compares `polled.readAt`, every scan is an event. Count for the reference: onboard 8 DI × 10 scans/s = 80/s; extension 36 DI × 5/s = 180/s; **260 events/s** from the DI alone, each fanned out to the home driver and to every subscribed client. With a correct compare (`value` and `counter` only) it is about 0 when nothing moves [I]. Nobody owns the scan-to-event step (fread-001) | 260 events/s × (home driver + 3 `api-ws` clients) ≈ 1 000 deliveries/s [I]; fan-out cost is `r-fanout`'s | Name the owner in 12 §9: after `updateFromScan`, compare the decoded `value`/`counter` per endpoint, never `polled`; emit `polled` change only on the `stale` flip | decision? Y (needs fread-001)

### 11.2. Counter block (F-home-002 hand-off)

R-bus-005 | ok | 15 §5, research/08 §5, f-home F-home-002 | The counter block at 5 s costs 33.8 ms per 5 s per xS11 (0.68 %), 2 % for all three. That is cheap; the cost of F-home-002 is latency, not bus time: a missed press is replayed up to 5 s late, and if `value` and `counter` are one `@` reading they come from two blocks with two `readAt` values [V F-home-002]. If someone lowers `slow` to fix the lag, the load follows the table in section 2: 200 ms = 68.6 % | 33.8 / 5000 = 0.68 % | Keep 5 s. For faster replay use DirectSwitch (research/08 §5) or a 1 s medium block (3 × 33.8 / 1 s = 10 %); do not use fast | decision? N

### 11.3. Writes on a shared line

R-bus-006 | watch | 11 §2 (FIFO mutex), 12, 21-01 §3.2, C-hdrv-027 | No write priority on a line (only inside one instance, C-hdrv-027). A write waits for one in-flight request: ≤ 11.9 ms + 33.8 ms on the slow tick plus the queued blocks of the other units, so ≤ 137 ms [I]. A scene that switches 13 relays of one xS11 as 13 × FC5 is 134 ms; three units 0.40 s; during it scans are delayed [I] | 13 × 10.3 = 134 ms vs one FC15 11.9 ms | `onoff-from-output` (21-01 §3.2) writes "all outputs"; let the binder merge writes to adjacent coils of one unit in one tick into one FC15; writes go to the head of the line queue | decision? N

R-bus-007 | minor | 15 §5, C-base-084 | If the master watchdog is enabled, nothing refreshes it (C-base-084). The cost of doing it right is small: refresh at 25 % of 2500 ms = every 625 ms, one FC6 per unit = 3 × 10.3 ms / 0.625 s = **4.9 %** of the line [I] | 4.9 % | State in 15 §5 that the MWD is off by default, or that `hw-modbus-kit` refreshes it at `timeout / 4` and add it to the load check | decision? Y

### 11.4. DALI

R-bus-008 | risk | 18 §3, §9.3, §10.1, 21-01 §3.4, §3.6; C-bus-040, C-bus-045, C-bus-051 | The bus is one 25 ms-per-command resource with no queue rule (C-bus-040). Concrete saturation points [I]: 8 gear in `up()`/`down()` loops = 100 %; 4 ramping lights = 100 %; one tunable-white ramp = 50 %. A `SET` or a status poll behind a saturated queue waits unbounded. 18 §3 `buffer-full` is only a controller-side kind [V] | 8 × 12.5 % = 100 %; 4 × 25 % = 100 % | (1) One FIFO per bus, one frame in flight, three priorities (commissioning > `SET` > poll) as in C-bus-040. (2) Bus budget: ramps take at most 50 % of the bus, extra ramps are skipped, not queued (`'skip'`). (3) 21-01 §3.4: for DALI use the gear's own fade (`fadeTime` once, then one `dapc`) and keep the 200 ms ramp only for `fadeTime`-less cases. (4) Group and broadcast frames for several gear | decision? Y

R-bus-009 | risk | 18 §10.1, C-bus-044, C-bus-045, C-bus-047 | Startup re-push occupies the bus for 12–13 s (20 gear) and 38–42 s (64 gear), in the start path, with no priority, and for fields that may never have been read or written [I]. It also changes physical state (lights jump) | 20 × 0.6 s | Push config fields only when they differ from a read at `saveDevice` time; never `intensity`; run it as the lowest priority and as a background task, not part of `start()`; limit to N gear per second | decision? Y

R-bus-010 | watch | 18 §10, C-bus-059 | The `status` poll costs 0.8 s per round for 20 gear (0.27 % at 5 min), but if all 20 queries are queued at once they delay a switch press by up to 0.8 s [I]. Interval is not in `DaliConfig` [GAP] | 20 × 40 ms | `statusPollMs` default 300 000, one gear per tick (round robin, as in C-bus-059) | decision? N

R-bus-011 | minor | 18 §8 | `traffic` is `subscribe: true` and every frame, including our own, is an event: ≤ 40/s when the bus is full. In ordinary use 1–2/s. The Console (raw wire) shows it; the cost is fan-out [V, I] | 1 event per 25 ms | Coalesce `traffic` events per subscriber at 10/s or drop to the Console only (as 11 `raw` is) | decision? N

### 11.5. 1-Wire, system, ISM8

R-bus-012 | watch | 16 §2, §7, C-bus-008, C-bus-011, B-time-013 | See section 6: sequential uncached scan of 10 sensors is ≈ 8 s of bus time; `intervalMs` min 1 invites 1 s scans that cannot finish; cached reads give `readAt` up to 15 s old [I] | 8 s per pass | Reads sequential; `effective = max(configured, 1.2 × last measured pass)`; use `simultaneous` convert, then read; stamp `readAt` with the conversion time; min `intervalMs` 5000 | decision? N

R-bus-013 | minor | 17 §4, C-bus-022 | `load` floats change on every scan, so "emit on change" is one event per scan and subscriber; the interval is not in the doc. At 1 s that is 1 event/s per subscriber for a number nobody reads at 1 Hz [GAP] | 1 event/s | `scan.intervalMs` 10 000 and emit only on a threshold (C-bus-022) | decision? N

R-bus-014 | watch | 24 §5.2, §8; 26 §6; C-hdrv-030 | ISM8 bus time is trivial (≈ 70 B/s). The resource at risk is the per-datapoint write budget (48/day), which a retry loop without an interval can spend after each ISM reconnect [V, I] | 48 writes/day per datapoint | At most one write per datapoint per `writeMinIntervalMs` for the same desired value; stop after N refusals until `desired` changes | decision? N

### 11.6. Clarity of the time base

R-bus-015 | minor | 11 §4, research/08 §2, 25 §4 | The pacing term is not one number: research/08 uses t3.5 = 2.005 ms at 19200 and 4.01 ms at 9600 8O1; 25 §4 says "≈ 4 ms at 9600"; AirGENIO and MIM add `gapMs` 50 after each response, on top of or instead of t3.5? Not stated [GAP]. My tables take `gapMs` as replacing t3.5 (the gap is the larger); if it adds, AirGENIO is 6.2 % → 6.4 % (no effect) | 4.0 ms vs 50 ms | Say in 11: pacing = max(t3.5, `gapMs`) | decision? N

## 12. Per-bus summary (reference deployment)

| Bus | Load | Peak/burst | Limit in docs | Verdict |
|---|---|---|---|---|
| Internal RS-485, 3 × xS11 @19200 | 19.9 % | 137 ms | cycle < 25 % MWD (625 ms) | ok (risk if a unit dies: R-bus-001) |
| Onboard TCP loopback, 2 sections | 24.4 tps, ≪ 1 % wire | – | none | ok |
| External RS-485 @9600 (AirGENIO + 1) | 8.3 % | 283 ms | none (C-base-082) | ok |
| 1-Wire, 10 sensors | 1.4 % (simultaneous) to 13 % (sequential uncached) | 8 s per pass | auto-throttle, no formula | watch |
| DALI, 20 gear | idle < 1 %; 25 % per ramping light; 12.5 % per `up()` | startup 12–13 s | none | risk |
| ISM8 (TCP) | ≈ 70 B/s | read-all fill 2 min | 48 writes/day | ok |
| MIM line (sensitivity, 3 flats) | 18–31 % @9600 | 4 s round | `gapMs` ≥ 10 | watch |

## Checked and consistent

- research/08 formula against 15 §5's "four xS11 ≈ 77 ms, eight ≈ 154 ms": 4 × 19.2 = 76.8 ms with the 10-register block. Agrees [V].
- 24 §5.2: 48 writes/day = 100 000 in 5.7 years: 48 × 365 × 5.7 = 99 864. Agrees.
- 25 §4 budget: 6 units ≈ 1 s per 10 s: 1.03 s computed. Agrees; the house figure "3–4 s" is the upper case with unshared gaps.
- 26 §5.2 wear table: 40/day × 150 days = 6 000/season; 100 000 / 6 000 = 16.7 seasons, doc says ~16 years. Agrees.
- 21-03 poll rates (100 ms onboard, 200 ms extension) agree with 14 §8 and 15 §5 (b-time).
- Onboard and extension have separate transports and schedulers, as research/08 §4 asks.
- A unit that never handshakes costs no bus time (15 §9, 12 §10 order).
- ISM8 `readAll` is once, never periodic (libs/01 §5.2); no ISM8 bus time is spent polling.
