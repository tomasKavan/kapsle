# r-process — resources: worker/thread model, event loops, message copying, startup, memory vs the Patron's RAM, generations on disk

Method: brief 00-brief §4.4. Docs read in the working tree: 01 §3/§8/§11, 02 §5/§7/§8, 03 §2.2/§6, 04 §6/§9, 05 §9-§12, 07 §3, 10 §5-§11, 11 §8, 12 §12, 15 §5, 17 §6, 19 §6, 29 §3-§4, 33 §9/§11, basics/01 §3.2.2. Earlier findings are cited by id (L-xxx = b-lifecycle, F-DIAG = f-diag, F-boot / F-plugin = f-boot / f-plugin, B-time = b-time), not re-derived.
Tags: **[V]** stated in a doc (§ or research file), **[I]** my estimate or inference, **[GAP]** unknown, a decision or a measurement is needed.
Verdicts: `ok | watch | risk`. Hardware figures come only from `docs/dev/research/` (file cited) or are [GAP].

## 1. Assumptions

| # | Assumption | Source | Tag |
|---|---|---|---|
| A1 | Patron RAM = 1 GB (taken as 1024 MB), eMMC 8 GB | research/02-hardware-model.md §2 Patron row ("i.MX 8M Mini, 1 GB / 8 GB eMMC"); research/10-test-kit.md ("1 GB RAM, 8 GB eMMC") | [V] |
| A2 | CPU core count of the Patron, eMMC write speed and fsync latency | not in `research/` (research/02 gives only "i.MX 8M Mini"; the "A53 600 MHz" line is the Gate) | [GAP] |
| A3 | Instances in the reference deployment: 12 drivers (main, kv, system, modbus, onboard, extension, onewire, dali, home, almanac, heating, ventilation) + `api-ws` = **13 workers**; + `bootstrap` api when `main.bootstrap.enabled` is `auto`/`always` = **14** (spawned whenever not `off`: 03 §6.1; it only closes its listener, 03 §6.2) | brief §4.4; 03 §6.1 | [V]+[I] |
| A4 | Placement: every instance `worker_thread` (default) | 01 §3, 02 §7 step 3 (`run` default), 29 §3 | [V] |
| A5 | A worker costs "roughly 3 MB per instance beyond a shared-heap baseline for a representative dependency load" | 01 §3 | [V] (number), what the baseline and the load are: [GAP] |
| A6 | Bare Node process RSS B = 40 MB (my number; software, not hardware; **to be measured**) | none | [I] |
| A7 | Pessimistic worker w_p = 20 MB for a worker that loads `serialport`, `modbus-serial`, `node:sqlite` or matter.js (19 §6) | none | [I], to be measured |
| A8 | Event rate ceiling: 150 events/s into messaging, 200 B per event as JSON, 3 WS sessions all subscribed | built below in §4 | [I] |
| A9 | systemd defaults when the unit sets nothing: `RestartSec=100ms`, start limit 5 starts in 10 s, `TimeoutStopSec=90s` | systemd defaults; the unit sketch sets only `Restart=always` (basics/01 §3.2.2) | [I] |
| A10 | Size of one plugin generation G = 100 MB (one plugin package + its dependencies; `@kapsle/*` is never in it, 04 §9.3) | none | [I], [GAP] |

## 2. Process map of the reference deployment

```
systemd ── kapsle (one OS process, `kapsle run`)
            ├─ main thread: main (config, runner, logging sink, loads every driver/api module, 02 §7 step 4)
            ├─ worker: main driver      (03 §2.1; also resolves plugins for validate/apply, 03 §2.2)
            ├─ worker: kv               (linked from every instance, 02 §5)
            ├─ worker: system, modbus, onboard, extension, onewire, dali, home, almanac, heating, ventilation
            ├─ worker: api-ws           (sessions, relay, /ui, /upload; 3 clients)
            └─ worker: bootstrap        (only when enabled != off)
  child processes only on demand: npm install (04 §9.3), autogen.py (14 §5), unipiid (14 §5)
```

Facts:

- One event loop per instance, none shared with `main` [V 01 §3, §8]. So 14 loops + the main loop.
- Every `worker_thread` instance shares **one OS process** with `main` [V 01 §8]. A native crash, an OOM kill, or a `process.exit` takes all of them down. The doc says so for crashes: "it takes `main` and every other instance sharing that process down" [V 11 §8].
- `kv` is linked from every instance but itself [V 02 §5, 05 §9]. All KV traffic goes through one loop and one SQLite file.
- No `resourceLimits`, `--max-old-space-size`, `MemoryMax` or CPU limit anywhere in the design docs [V, `grep` of `docs/dev/design`: no hit].
- Links: kv has 12 dependents (11 other drivers + `api-ws`), +1 with `bootstrap`; `api-ws` with `['*', main]` has 12 links, one of them the kv link counted once (05 §9). Driver-to-driver edges ≈ 10 (home → onboard/extension/onewire/dali/almanac, extension/onboard → modbus relay, heating/ventilation → home or onboard) [I]. Total ≈ 12 + 11 + 10 = **33 Unix sockets** [I]. Cost negligible.

## 3. Memory baseline vs the Patron's 1 GB

| Item | Doc case | Pessimistic case | Grows with | Tag |
|---|---|---|---|---|
| `main` process: Node base B + all driver/api code loaded in step 4 | 40 + 30 = 70 MB | 150 MB | number of types in config | [I] (A6) |
| Workers: 14 × w | 14 × 3 = 42 MB | 14 × 20 = 280 MB | per instance | [V] 3 MB (A5), [I] 20 MB (A7) |
| KV mirror (everything resident, no eviction) | [GAP] | [GAP] | data stored | [V 10 §8] |
| Home driver: 120 devices, 40 rules, templates, optional Matter controller | [GAP] | [GAP] | per device, per rule | r-home owns |
| `api-ws`: projection + schema cache per linked driver, 3 sessions | [GAP] | [GAP] | per endpoint, per session | [V 29 §4, §6]; r-fanout owns |
| **Sum of the first two rows** | **112 MB = 11 % of 1024 MB** | **430 MB = 42 %** | | |
| Child processes at install: `npm install` | not counted | not counted | per install | [GAP] size |

Arithmetic: 70 + 42 = 112; 112 / 1024 = 10.9 %. 150 + 280 = 430; 430 / 1024 = 42.0 %.

Verdict: **watch**. The doc's 3 MB is unverifiable (A5). The spread between the cases is 4× and the ceiling is 42 % before the OS, page cache, KV, home and the install peaks (§6, R-PROC-007).

## 4. Message copying and CPU of the steady state

Path of one value: driver encodes JSON per subscribed link → api-ws decodes → ws-kit encodes per session [V 05 §11: "length-prefixed JSON"; 33 §6]. No shared memory, no transfer list: every hop is a copy by design.

| Step | Number | Arithmetic | Tag |
|---|---|---|---|
| Scan results per second (upper bound): internal line 3 units at fast 200 ms | 15/s | 3 / 0.2 s | [V 15 §5 rate `fast: 200`], [I] one block per unit |
| Wire ceiling of an internal line with 4 units | 52 transactions/s | 4 / 77 ms (research/08-latency-and-scan-budget.md §4: "Four xS11s on one RS-485 line … ≈ 77 ms") | [V] research |
| External line, 2 devices | ≤ 10/s | 2 / 0.2 s | [I] |
| Onboard (TCP loopback) | [GAP] | rates are config (14 §2) | [GAP] |
| Ceiling used (A8): scan 75/s + home-derived events ×2 | 150 events/s | 75 × 2 | [I] |
| Copies per event | 6 | driver encode ×2 links (api-ws, home) + api decode ×1 + ws encode ×3 sessions | [I] |
| Bytes copied | 180 kB/s | 150 × 200 B × 6 | [I] |
| CPU for JSON | ≈ 0.5 % of one core | 150 × 6 × 5 µs = 4.5 ms/s (5 µs per small JSON op is my estimate) | [I] |
| Budget in research | software < 1 ms per Modbus transaction; local round trip ≈ 0.2 ms; loop lag < 5 ms p99 | research/08 §6 table and §1; "a whole HTTP round trip on loopback is ~0.2 ms" | [V] research |

Verdict: **ok**. Copying is far below the wire time. The cost is not the copy but the number of loops that must stay unblocked (R-PROC-005, R-PROC-011).

## 5. Findings

Format: `id | severity | docs § | finding [tag] | evidence | proposed resolution | decision?`

### A. Process model and isolation

R-PROC-001 | minor | 01 §3, 02 §8 | Memory per instance rests on one unverified sentence; no doc gives a per-instance or total RSS budget for 1 GB. Doc case 112 MB (11 %), pessimistic 430 MB (42 %) of RAM, before KV, home, api-ws data and install peaks [V]+[I]. Verdict `watch`. | 01 §3: "roughly 3 MB per instance beyond a shared-heap baseline for a representative dependency load"; §3 above | Put a measured table in 01 §3 (RSS of `main`, an empty worker, a worker with `serialport`, with matter.js) and a budget line for the reference deployment. The M3.14 decision is only "who measures and where it is written". | Y

R-PROC-002 | minor | 02 §7 step 4, 04 §6.2, 04 §9.4, F-boot-005 | `main` imports (`registry.resolve`) every driver and api module of the config, in its own process, at every start; a loaded module "cannot be unloaded". So `main` holds all code that every worker also holds: matter.js, `serialport`, `node:sqlite`, the plugin. The same code is therefore loaded 2× (main + the instance), up to 4× for a UI plugin (main, main-driver worker for `describe`, `api-ws` worker for `inspector`, the instance) [V]+[I]. Reference: 1 plugin package, so small; grows per package. Verdict `watch`. | 02 §7 step 4 `await registry.resolve<ModuleDescriptor<unknown>>(...)`; 04 §9.4 "a loaded module cannot be unloaded"; 34-02-03 §7 (`inspector` imports at configure) | Main needs only `config`, `rules`, `declaredLinks`, `isConfigEqual` (pure functions). Split the descriptor file from the instance code (`plugin.js` lazy-imports the instance), so main never loads driver code. Same fix as F-boot-005 (isolation). | Y

R-PROC-003 | major | 01 §3, 01 §8, 11 §8, 12 §12, 13 §1 (serialport), 29 §3, 02 §7 step 3 | The default placement is `worker_thread` for every instance, including those that use native `serialport`. In the reference deployment up to **3 instances** use serial lines (extension on the internal RS-485, the external RS-485 line, DALI when serial; [I] which driver owns the external line). A native fault in any of them ends `main` and all 14 workers, i.e. the whole PLC runtime: heating, ventilation, lights. Doc: "Nothing checks it", "the config author's own call" [V]. | 01 §8: "both share one OS process … only `child_process`'s own separate process survives that"; 11 §8: "under `worker_thread`, it takes `main` and every other instance sharing that process down" | Make the safe choice the default: a descriptor field `placement: 'child_process'` (default for modules that import `serialport`), still overridable by `run:`. Cost of 3 children: 3 × (B − 3 MB) = 3 × 37 = **111 MB** [I] (A6), plus 3 IPC channels. Cheap against losing the daemon. | Y

R-PROC-004 | major | 01 §3, 01 §8, basics/01 §3.2.2, 02 §8 | No limit exists for one instance: no `resourceLimits` on `Worker`, no `maxOldGenerationSizeMb`, no unit `MemoryMax`. A leak or a runaway allocation in one driver (the 50 MiB upload relay R-PROC-007 is one such path) is an OOM of the **daemon**: the kernel kills one process, which holds all workers. "Isolation" in 01 §3 covers a thrown exception and a blocked loop, not memory [V]+[I]. | 01 §3: "a module's own bug stays contained to that module"; unit sketch has no `MemoryMax`; `grep resourceLimits` in the design: no hit | Set `resourceLimits: { maxOldGenerationSizeMb }` per worker from one default (e.g. 64 MB, a `run`-head key `memoryMb` to raise it); a worker that exceeds it dies alone (`ERR_WORKER_OUT_OF_MEMORY`) and `onInstanceLost` handles it (05 §12). Add `MemoryMax=` to the unit as the outer wall. Needs R-PROC-001's measurements for the numbers. | Y

R-PROC-005 | minor | 07 §3.2, 05 §11, 02 §8 | `main` is the single log sink for 14 isolates. 07 §3.2 promises "a bounded size and a drop-oldest policy under backpressure" for `ctx.log`, but gives no size, and a `worker_thread` message port has no backpressure signal: `postMessage` never blocks and never refuses; the queue lives on the receiver's side. So when `main`'s loop is busy (startup, F-boot-005 imports, reload), log messages pile up in `main`'s memory without a bound, and the sender cannot drop the oldest [V]+[I]. A bus-loss warning storm (F-DIAG-22) is the likely trigger. Verdict `watch`. | 07 §3.2: "fire-and-forget, never awaited, queued with a bounded size and a drop-oldest policy under backpressure" | Name the mechanism: the worker keeps a counter of unacknowledged log lines; `main` acks every N (credit window, e.g. 256 lines). Over the window, drop the oldest in the worker and count `dropped`; log one `warn` with the count. | Y

R-PROC-006 | minor | 05 §11, 33 §6 | Steady-state message copying: 6 copies per event, ≈ 180 kB/s and ≈ 0.5 % of one core at the A8 ceiling (150 events/s). [I] (§4). Verdict `ok`. Grows per event and per subscribed session (+1 copy each). | §4 table; research/08 §6 "Software overhead per Modbus transaction < 1 ms" | None. Re-check when r-fanout sets session numbers: 64 sessions (33 §11 `maxSessions`) would make 2 + 1 + 64 = 67 copies per event, 150 × 200 B × 67 = 2 MB/s, 150 × 67 × 5 µs = 50 ms/s = 5 % of one core in `api-ws` alone [I]. | N

### B. Upload and large messages

R-PROC-007 | major | 33 §9, 33 §11, 05 §11, 06 §2 (`bytes`), 03 §2.5, F-plugin-006 | A `.tgz` upload is expanded in memory at `$upload` swap: `{ "$upload": ref }` becomes a `bytes` value inside a request that crosses the link as JSON. **No doc says how `bytes` is encoded in JSON** [GAP] (06 and 05 are silent; 05 §13 requires "round-trips through JSON unchanged"). Default `upload.maxBytes` = 50 MiB = 52 428 800 B. With base64: 66.7 MiB per string (50 × 4/3). Copies alive in `api-ws`: bytes 50 + base64 66.7 + JSON string 66.7 + frame Buffer 66.7 ≈ 250 MiB; in the main-driver worker: receive buffer 66.7 + string 66.7 + parsed value 66.7 + decoded 50 ≈ 250 MiB. Upper bound **≈ 500 MiB ≈ 49 % of 1 GB** [I]; GC makes the real peak lower, but both workers sit in one process. With a naive `JSON.stringify(Uint8Array)` (an object of 50 M keys) it does not fit at all. It happens twice (inspect, install). The typical case (the 4 813 000 B example in 33 §9) is ≈ 10 × 4.6 MB ≈ 46 MB, fine. Also: the limit is per session (`maxRefs` 2 × 50 MiB = 100 MiB), and there is **no global cap**: 64 sessions × 100 MiB = **6 400 MiB** of temp files in "the api's runtime directory", which the doc does not name (tmpfs = RAM [I]; eMMC = 8 GB, research/02). Verdict `risk`. | 33 §9 "Swap at relay … becomes the bytes, a `bytes` value (06)"; "Where: a temporary file in the api's runtime directory"; 33 §10 config: `upload: { maxBytes: 50 * 2 ** 20, maxRefs: 2 }`; 33 §11 limits table | Do not carry the bytes over the link. Pass `{ path, size, sha512 }` of the temp file (same host, same user), and let `main` driver read it (it already extracts the tarball to a directory). Name the directory (on eMMC, `/var/lib/kapsle/tmp`, not tmpfs). Add `upload.maxTotalBytes` (e.g. 64 MiB) over all sessions. Lower the default `maxBytes` to 16 MiB. | Y

### C. Startup and shutdown

R-PROC-008 | major | 02 §7 step 6, 05 §12 (`startAll`), 14 §5, 18 §10.1, 15 §6, L-013, B-time-008, F-boot-001 | Cold start has no time budget, and each barrier waits for the slowest instance with no limit. Critical path [V]: assembly (reads every `package.json`) → `main` resolves all 12 types in its own process → spawn 14 workers → **`kv.configure` alone** → barrier 1 (all `configure`) → barrier 2 (all `start`). Items that can make a barrier long: `autogen.py` as a child process and `unipiid` at `onboard.configure` (14 §5); handshake per unit at `configure` (15 §6): 5 units × ≈ 19 ms (17.2 ms for 10 registers, research/08 §1 table, + t3.5 ≈ 2 ms) ≈ 0.1 s when all answer, but a missing unit waits for its timeout, whose default no doc states (B-time-010); DALI re-push of intensity, fade and groups at `configure` for 20 gear (18 §10.1; DALI bus timing is not in `research/`: [GAP]); `inspector` imports every UI plugin at `api-ws.configure` (34-02-03 §7). There is no number for the whole start (target time: [GAP]); worker boot on the Patron: [GAP] (A2: core count unknown). With bootstrap `auto`, a ws api that hangs in `configure` keeps the UI absent and the bootstrap listener closed (L-013). Verdict `risk`. | 02 §7 step 6: "awaiting all of them"; 05 §12 `await Promise.all(runners.map(r => r.start()))`; L-013 "No time limit on `configure()` or `start()`" | (1) One `Runner` limit per hook, default 30 s, then `failed` and the barrier moves on (needs L-003's rule). (2) State a start budget for the reference deployment and measure it once on a Patron (spawn, import, configure, start per instance: log one `info` line per phase with `ms`). (3) Rule for drivers: bus I/O belongs in `start`/background, not in `configure` (L-001, L-017, L-018 point the same way). | Y

R-PROC-009 | major | 02 §8, 04 §9.4, 05 §12, 29 §3, 19 §3 (`TemplateState.save`), 10 §9, L-012, B-time-008, F-plugin-002 | `drain` and `stop` have no deadline and no order; an api drains until its slowest in-flight call ends, and a client may set a call deadline up to 600 s (`maxTimeoutMs` 600 000, 33 §11). `restartDaemon` has a circular wait (F-plugin-002). So a stop (`systemctl stop`, `restartDaemon`, `reload` removing an instance) can last up to 600 s [V]+[I]; systemd then kills at `TimeoutStopSec` (A9: 90 s) [I]. What a SIGKILL costs: KV writes are write-through (sqlite first, then mirror, 10 §9: nothing acknowledged is lost); the home driver's `TemplateState.save` is debounced to 5 s and "flushed on stop/drain", so a hard kill loses **≤ 5 s** of template state [V 19 §3]; logs in the worker queue (R-PROC-005) are lost. A reload `prepare` barrier is blocked by the same wait. Verdict `watch` (loss is small, the wait is the cost). | 29 §3 `drain`: "requests in flight finish within their deadlines"; 33 §11 `maxTimeoutMs` 600 000; unit sketch has no `TimeoutStopSec` | One rule in 02 §8: `drain` ≤ 3 s, `stop` ≤ 3 s, then `terminate()`/`kill()`; whole-daemon stop = apis first, drivers by in-degree, `kv` last, total ≤ 20 s; set `TimeoutStopSec=30` in the unit. (Same as L-012, B-time-008; this is the resource number to put in it.) | Y

### D. Restart, wedge, supervision

R-PROC-010 | major | 05 §12, 02 §7.1, basics/01 §3.2.2, F-DIAG-04, F-boot-013, L-009, F-plugin-003 | Two restart behaviours, both costly in different ways. (a) **Instance level: none.** A crashed or `reportFatal`ed instance stays `failed` until a human acts (05 §12: "Neither path is retried automatically"). Resource cost: zero CPU, but the PLC loses a function until someone notices (F-DIAG-04). (b) **Daemon level: unbounded.** `Restart=always` with no `RestartSec`/`StartLimit` in the unit sketch. A start that fails (F-plugin-003: update breaks a static type) loops at systemd defaults, 5 starts in 10 s then the unit stops (A9) [I]. Every loop costs a full start: spawn of 14 workers, imports, `autogen.py`/`unipiid`, and the **re-actions at start** of L-015/L-016 (DALI re-push, heating `baseline` with all valves open, home `startUp` on every light and relay): bus time and **relay switch wear** at every loop [I]. Native crash (R-PROC-003) takes this path for any serial instance. Verdict `risk`. | 05 §12 "Neither path is retried automatically"; basics/01 §3.2.2 `Restart=always`; 26 §7 (via L-016) | Add per-instance supervision with a hard cap, so a crash stays one worker: `restart: on-failure`, backoff 1, 2, 5, 10, 30 s, at most 5 restarts in 10 min, then stay `failed` and raise `lastError` (F-DIAG-03). Default on for `apis.*` and read-only drivers (system, almanac, onewire); off for actuator drivers (heating, rainwater, dali) until L-016 is settled. In the unit: `RestartSec=5`, `StartLimitIntervalSec=300`, `StartLimitBurst=5`. Cost: one respawn ≈ the §3 per-worker cost + that driver's `configure`; negligible at the capped rate. | Y

R-PROC-011 | major | 05 §3, 01 §8, research/08 §6 (target), F-DIAG-05 | A wedged instance is invisible and costs a core. The link is a Unix socket and stays open while the worker spins; "There is no `$ping`" [V 05 §3]. A blocked loop burns one core for ever (core count [GAP], A2) and every dependent waits for its deadline (5 s default, 33 §11). Research sets a target "Event-loop lag under full scan load < 5 ms p99" (research/08 §6) but **no doc measures or reports loop lag, RSS or CPU per instance**: `grep monitorEventLoopDelay|rss|memoryUsage` in 02, 03, 07, 17: only `/proc/<pid>` rows for the OS processes (17 §6), which see one PID for the whole daemon, not 14 workers [V]+[I]. So the 5 ms target cannot be checked on a running system. Verdict `risk`. | 05 §3: "There is no `$ping`: liveness is a property of the transport"; 17 §6 `Process = { pid, name, cpuPct, rssKb }` | One heartbeat on the **runner channel**, not on messaging: `main` sends `ping` to each runner every 5 s (14 / 5 = 2.8 msg/s, nothing); the bootstrap answers with `{ loopLagP99Ms, rssKb, heapUsedKb }` from `perf_hooks.monitorEventLoopDelay` and `process.memoryUsage()` (per `Worker` use `worker.performance.eventLoopUtilization()` and `resourceLimits`). No answer in 15 s → `onInstanceLost('wedged')` + `terminate()`. Publish the numbers in `InstanceInfo` (03 §2.3) so Drivers shows them. One mechanism covers F-DIAG-05 and the resource view. | Y

### E. Shared bottleneck, disk

R-PROC-012 | minor | 10 §8, 10 §9, 02 §5, 19 §3 | `kv` is a shared single-threaded bottleneck. 12 instances (13 with `bootstrap`) depend on it; every write is a synchronous SQLite write on its loop, "briefly blocks the driver's own event loop" [V 10 §9]; durability is "sqlite first, then mirror, then respond", so each acknowledged write waits for the disk. fsync latency on the Patron's eMMC is [GAP] (not in research/). The mirror holds all data in RAM without eviction [V 10 §8]. Verdict `watch`: the load is small only while writers stay debounced (19 §3: 5 s). Storage costs and bytes: r-storage. | 10 §9 "This does briefly block the driver's own event loop"; 10 §8 "there is no eviction, because everything stays resident" | State a per-key and total size cap in 10 (e.g. 1 MiB per value, 32 MiB total) so RAM cost is bounded; let `kv` measure its own write time and log a `warn` above 50 ms. | N

R-PROC-013 | minor | 04 §9.2, 04 §9.3, 04 §9.5, 03 §2.5, F-plugin-005, F-plugin-008 | Generations on disk. Retained: `current`, `previous`, `next` = **3** npm projects; `install` builds from "a copy of `next`, or of `current`", so a 4th exists during a build; `inspectPackage` needs a scratch dir (F-plugin-005); the upload temp file (R-PROC-007) is a 5th item [V]. Rule at start: any other generation is deleted [V 04 §9.2]. Disk with A10 (G = 100 MB): 4 × 100 = 400 MB, 5 × 100 = 500 MB = **6.3 % of 8 GB eMMC** (500 / 8000) [I]; with a 300 MB plugin set 1.5 GB = 19 %. The npm **cache** is not mentioned (`npm install` as the `kapsle` user writes `~/.npm/_cacache`; the user's home and size are [GAP]) and grows with every install. Wear: each install rewrites a full project tree; startup promotion deletes one; both rare (human-triggered). Verdict `ok` for the reference (1 plugin package), `watch` for the npm cache. | 04 §9.2 "from a copy of `next`, or of `current` when nothing is staged"; 04 §9.3 npm command has no `--cache` | Set `--cache /var/lib/kapsle/plugins/.npm-cache` and delete it after each install (or `--prefer-offline` off); hard-link instead of copy for the working copy (`cp -al`, same filesystem) so a copy costs no data. Add the free-space check (`> 3 × size of current`) before building. | N

### F. Hand-offs, noted for completeness

R-PROC-014 | minor | 04 §6.2, 03 §2.2, 02 §8 | Plugin and manifest costs are small in the reference and grow only by package count: the manifest is plain strings and goes to every worker by `postMessage` (04 §6.1: "Every process gets the whole manifest"); each worker builds its own `PluginRegistry` (02 §8); `resolve` is memoized per process, failures too, "no retry until the next start" (04 §6.2). One consequence for resources: a plugin import that failed once costs nothing again, but a plugin that leaks at import is paid in `main`, main-driver, api-ws and the instance (R-PROC-002). Verdict `ok`. | 04 §6.1, §6.2 | None; revisit when M3.15 sets package counts. | N

## 6. Memory peaks to add to §3 (transient, per event)

| Event | Peak [I] | Where | Finding |
|---|---|---|---|
| `installPackage` with a 50 MiB tarball | ≈ 500 MiB upper bound (§R-PROC-007) | api-ws + main-driver worker | R-PROC-007 |
| `npm install` child on the PLC | [GAP] (no figure in docs or research) | child of main-driver | R-PROC-013 |
| Reload with `changed` ids | 2 copies of each changed instance until the old one stops (stop in prepare, commit spawns a new one, 02 §7.1) = at most one extra w per changed instance at a time, 1 × 20 MB pessimistic | workers | ok |
| Cold start | all 14 workers boot in parallel = 14 × w at once, plus main's imports | process | R-PROC-008 |

## 7. Measurements to ask for (nothing in the docs can answer these)

1. RSS of `main` after step 4, of an empty worker, of a worker with `serialport`, with `node:sqlite`, with matter.js, on a Patron (A5, A6, A7).
2. Cold start wall time per phase (assemble, resolve, spawn, configure, start) and event-loop lag p99 while the 12 drivers scan (target research/08 §6: < 5 ms).
3. fsync latency of one `kv` write on the Patron's eMMC (A2).
4. Size of one plugin generation and of the npm cache after 5 installs (A10).
5. Core count of the Patron (A2): decides how much of the startup is parallel and what one wedged worker costs.

## Checked and consistent

- `worker_thread` default and `child_process` option: 01 §3 = 02 §7 step 3 (`run` default) = 02 §8 `Placement` = 29 §3 = 10 §11 = 17 §9 (placement). No third placement left, apart from the stale words listed in L-022.
- One event loop per instance, none shared with `main`: 01 §3, §8 = 02 §8 (own bootstrap in each worker) = 05 §11 (all links are sockets).
- Message size on the WS side: `maxMessageBytes` 1 MiB (33 §11) matches the `1 MiB` of 33 §2; upload goes over HTTP so a 4.8 MB package never meets that limit (33 §9).
- `kv` first, then the rest: 02 §5 = 02 §7 step 6 = 05 §12 `startAll`.
- Links: 05 §9 (`'*'`, kv implicit, once) = 02 §5; the socket count (≈ 33) is bounded by edges, not by clients.
- Generations: `current` unchanged while running, `next` promoted at start, other generations deleted: 04 §9.2 = 02 §7 step 1 = 03 §2.5 text.
- Log write path: only `main` holds pino (07 §3.2) = 02 §8 (`main` stays off the request path; it is on the **log** path only, which 01 §2 does not forbid).
- Wire-time arithmetic: 10 registers = 17.2 ms at 19 200 baud (research/08 §1) = the "≈ 17 ms" used in 15 §5; four units ≈ 77 ms = 15 §5.
