# M3.14 design audit — final report (z-report)

For: Tomas. Written 2026-12-08 by the wave-4 synthesis agent. Nothing in docs or code was changed.
Inputs: `z-part-1.md` (collisions, coder findings), `z-part-2.md` (E2E flows, seam map), `z-part-3.md` (security, resources). Docs are in `docs/dev/design/kapsle/` (working tree).
Tags: **[V]** stated in a doc · **[I]** inferred or estimated · **[GAP]** the docs are silent. Severity tags are the ones from the sources. Where I changed one, I say so.
Issue ids are kept as the parts wrote them: `Z1-nn`, `Z2-nn`, `Z3-S-nn`, `Z3-R-nn`; `Z2-L`/`Z2-m` are the lower-ranked rows of part 2. Raw ids (`ACC-`, `F-`, `C-`, ...) stay in the parts.

---

## 1. Summary

**Counts.** Part 1: 40 ranked (9 blocker, 31 major) + 30 short-form majors. Part 2: 34 ranked (5 blocker, 29 major) + 6 lower majors + 43 minors. Part 3: 30 security (5 critical, 23 high, 2 medium) + 20 resource (13 risk, 7 watch). 124 ranked issues collapse into **25 themes** (section 2); 31 decisions (section 3).
**Fix first:**
1. **T01 Open first API.** `/setup` makes a ws api with no `auth`/`acl`: any LAN host can `apply`, install a package, write relays. Part 3 calls it the root of S-06, S-07, S-13, S-25 for an unauthenticated attacker.
2. **T02 Dangerous methods and claimed outputs at `operate`.** `restartDaemon`, raw bus writes and the lock relay need only `operate`; the `proof` on `unlock` is walked around.
3. **T03 Outputs not made safe on stop, restart, crash, link loss.** Watchdog off by default; mains lock cleared when KV fails; failed strike off-write not retried. Physical effect.
4. **T04 Proof round trip cannot be sent** (30 vs 33 wire shapes): no `unlock`, `apply`, `installPackage` from the Inspector.
5. **T05 No wall clock** (07 bans `Date.now()`; 14 docs need calendar time). Cheap, and it unblocks the timestamp decisions. Also cheap and blocking: T06 (no owner for "scan result becomes an event").
**Solid** (from the "Checked and consistent" lists): deadline nesting and "a write is never re-sent"; want-list replay and coalescing; `kv` first and two start barriers; the error-kind mapping 05 to 29 to 33; config merge and secret-ref rules; token model, `Origin` rule, `actor` overwrite, proof nonce; upload ref design; KV namespace from `Origin`; wear arithmetic of 24/26; Modbus wire-time formula; introspection payload design.
**Checked:** the parts verified 32–46 % of their blocker/major claims; I re-read 10 more. All held, none dropped (section 6).

---

## 2. Themes, ranked

Ranking: severity first (critical/blocker), then the number of E2E flows the root cause breaks, then physical-safety effect.
Owner tasks: **M3.14** = doc edits in this task. **M3.15** = packages, TLS files, hardware and IdP facts. **M5.x** = later product docs. **new** = a task that does not exist yet.
Each theme says "decision: D-nn" where section 3 has the question.

### T01 · First API without `auth`/`acl`; bootstrap state; no first admin; no TLS rule
- **Severity:** critical (security) / blocker (design)
- **Layers:** core, api, auth, ui (7 flows: boot, auth, config, write, plugin, nodes, home)
- **Ids:** Z1-01, Z1-20 (part), Z2-01, Z2-10, Z2-11, Z3-S-01, Z3-S-07, Z3-S-08, Z3-S-14 (HTTP part)
- **Problem.** `POST /setup` creates `{ type:'ws', drivers:['*','main'], extensions:[{ use:'inspector' }] }` [V 03 §6.3]. No `auth`, no `acl`. 03 §6.2 still says the only window without auth is "before the first setup" [V]. No doc creates the first admin, and the `Secure` cookie is not stored over plain HTTP [V 30 §6.2; I for the browser effect]. Example: J1 "bootstrap form, add a driver in Config" has no step that gives a login.
- **Attacker and impact.** Unauthenticated LAN host (no `Origin` needed, 33 §2). Calls `main:apply`, `$upload` + `installPackage` + `restartDaemon` (code runs as the daemon user), writes any relay, reads logs [I]. A web page in a LAN browser can send a cross-site "simple" POST to `/setup` while the window is open [I]. Removing the last ws api reopens the window [V F-config-013].
- **Options.** A) `/setup` also creates `driver-auth` (local), `auth`, `acl` and the first admin (password in the form, or a one-time code in the journal, 10 min). ws-kit refuses `start` when `drivers` is not `[]` and `acl` is missing or before `auth`. Bootstrap closes only when a ws api is `running`. `/setup` needs JSON content type and a same-origin `Host`/`Origin`. B) Keep an explicit open "setup mode": loopback only, setup token in the journal, 15 min timer. **Recommend A.** Add the TLS rule: `auth` refuses to start without TLS, loopback, or a trusted proxy header; PIN and password routes refuse non-TLS (Z3-S-08 A).
- **Docs to edit.** 03 §6.1–§6.3, 33 §5/§10, 29 §5, 30 §3.3/§6.2/§7, 34 §1 J1/§2, 11 §4.1 example, 02 §7.
- **Owner.** M3.14 (rules); certificate acquisition is M3.15. Decision: D-03, D-04.

### T02 · Dangerous methods and claimed outputs are at default `operate`
- **Severity:** critical
- **Layers:** msg, drv, api, home
- **Ids:** Z1-13, Z1-14, Z2-17 (mark part), Z3-S-02, Z3-S-06, Z2-26 (confirm rule)
- **Problem.** `restartDaemon` has `—` in the mark column [V 03 §2.4 line 110], so `mutates` defaults to `operate` [V 09 §3.2]. The package methods are `administer` + `proof`, but `restartDaemon` is not listed there. No driver sets `access` on raw Modbus writes, `sectionWatchdog.saveConfig`, 1-Wire `store`, DALI raw `send` [V 11 §4.1: raw writes need `operate`]. A channel SET is `operate`, and `proof` sits on `unlock` only [V 21-09 line 127: "release on from elsewhere ⇒ an unlock, source 'unspecified'"]. Example: a guest with `operate` writes `ONB:2.unipi.ro.04` and the door opens with no proof.
- **Attacker and impact.** Authenticated low-role user, a script, a kiosk. Stops all drivers (heating, locks), writes any holding register, opens a door, defeats interlocks of 26/27 (01 §7 says they are "not enforced at runtime"). [I]
- **Options.** A) One marks table in 08/09: raw and maintenance methods `administer` (`saveConfig` with `proof`); `restartDaemon` `administer` + `proof`; an output bound by a home template or claimed by a safety driver refuses SET from any other origin (or gets `write: 'administer'`). B) Fix `restartDaemon` only and say `operate` means "holds the keys". **Recommend A.** Also: "a channel SET never confirms" in 34 §6, with a `safe: true` flag on a method to skip the confirm (Z2-26 A).
- **Docs to edit.** 03 §2.4, 09 §3.2/§3.11, 08 (new table), 11 §4.1/§6, 12 §11.2, 16 §5, 18 §8/§11, 21-09, 26 §5.4, 27 §5.5, 34 §6/J4, 34-03-01 §6.
- **Owner.** M3.14. Decision: D-05.

### T03 · Outputs are not made safe when the daemon dies, stops, restarts, or a link drops
- **Severity:** critical (physical safety)
- **Layers:** drv, home, core, node link
- **Ids:** Z1-27, Z1-28, Z3-S-04, Z3-S-05, Z3-S-22, Z3-S-24, Z2-33, Z1-29 (save-now part)
- **Problem.** 26 §7 says "PLC down: relays drop out (15's section watchdog)". Nothing enables that watchdog by default and nobody feeds it [GAP; narrowed after check D4]. 27 §10: "KV not reachable at start: defaults, mode `auto`, no lock" [V], so the mains refill lock is cleared exactly when KV fails. 21-09: the off-write after `pulseMs` can fail with `SourceUnreachable`; no retry, no alarm [V sources, "no retry" is GAP]; the lock keeps showing `locked`. A remote output has no lease: if the link drops with the bypass on, nothing re-asserts "off" [Z2-33]. "At daemon start" rules actually run on every instance restart (Inspector `restart`, config change, crash) and most drivers have no `reload` [V 26 §7, 27 §8].
- **Example.** Config apply restarts the heating driver: every zone goes to `baseline` (valves open) until room devices re-send, up to 5 min [V 26 §7]. A window-cover save is debounced 5 s [V 19 §3]; a crash 3 s after a move starts leaves `moving:false` on disk.
- **Attacker and impact.** A bug, a power cut, or an operator. Door left open while the owner sees `locked`; heater socket back on after restart; water valve stays open [I].
- **Options.** A) One rule in 02/09: a driver with outputs declares `safeOutputs` and writes them in `stop()`/drain unless the doc says "keep". Enable the section watchdog on every extension that has a safety relay and name the heartbeat owner. Mains valve normally closed on a watchdog relay. Start with the lock set when KV is unreadable. Retry the strike off-write until acked; `state: unknown` plus `alarm` meanwhile; `pulseMs ≤ releaseMs`. Remote output lease (caller re-sends every N/3, callee reverts after N). `save(value,{now:true})` at every move start. Rename "at daemon start" to "at instance start" and add `reload` where a restart is harmful. B) Commissioning text only ("kill the daemon, relays must drop"). **Recommend A, plus the B checklist.** A needs the list of config keys that really restart an instance (L-016).
- **Docs to edit.** 02 §7.1/§8, 09 §3.12, 15 §5, 18 §10.1, 19 §3, 21-01/-02/-06/-07/-09/-10, 26 §7, 27 §5.3/§8/§10, 24.
- **Owner.** M3.14 (rules); hardware checks M3.15; M5.x for 2N parts. Decision: D-13.

### T04 · Proof round trip not sendable; one proof strength for everything
- **Severity:** blocker
- **Layers:** api, auth, ui, home
- **Ids:** Z1-07, Z1-17, Z2-02, Z3-S-10, Z3-S-28 (part)
- **Problem.** 30 §8.2 shows `{ "id": 8, "call": "…", "proof": {…} }` and a refusal `{kind:'auth', code:'proofNeeded', kinds, nonce, exp}`. 33 §3 `WireRequest` has `address`+`method`, no `call`, no `proof`; `WireError` has no `kinds/nonce/exp` [V, verified by part 2]. About 18 types in 30 §3.1 (`Session`, `OpenArgs`, `Challenge`, `ProofArgs`, …) are never defined. The nonce can only come from a first refused attempt, but the UI docs say proof comes "before". `access.proof` is a boolean, so a 6-digit PIN at `l1` is enough proof for `main:installPackage` [V 30 §4.2/§8.2].
- **Attacker and impact.** Today: nobody can complete `unlock`, `apply`, `installPackage` from the Inspector. After a naive fix: a guessed or shoulder-surfed PIN of an `administer` user installs code that runs in the daemon [I].
- **Options.** A) 33 §3 gets `proof?: { nonce, kind, keyId?, sig?, pin? }`, the refusal gets a `proofNeeded` arm; rewrite 30's example in 33's shape; define the types; `argsHash` = SHA-256 of canonical JSON of the payload as sent without `actor` members, checked in `acl.beforeRequest` before the fill. `host.client.call` hides refuse, prove, retry. `proof: true | 'uv'`: `uv` for config, package, rollback; PIN only for doors; PIN login capped at `operate`; at most 3 failed PIN proofs per session. B) Proof as its own message type bound to the pending request id. **Recommend A.**
- **Docs to edit.** 30 §3.1/§8.2/§9.1, 33 §2/§3/§5, 09 §3.2, 29 §5, 34 §6, 34-02-03 §4/§5, 34-03-01 §6, 34-04-04 §7, 34-04-06 §4.1.
- **Owner.** M3.14. Decision: D-07, D-08.

### T05 · No wall clock; wire timestamps built from the monotonic clock, in seconds
- **Severity:** blocker
- **Layers:** core, msg, drv, home, api
- **Ids:** Z1-02, Z1-03, Z2-22, Z2-m05
- **Problem.** 07 §4.1: `now(): Millis; // monotonic; never wall-clock` [V]. At least 14 docs need calendar time: almanac minute tick and DST (22), token `iat/exp` and 30-day sessions (30), `syncClock` (28), revisions and rule consent time. 12 §9 stores `at = clock.now()` and publishes `readAt: new Date(b.at)`, a date near 1970 plus uptime [V]. `timestamp` is "uint32 epoch seconds on the wire" [V 06 §2], but 21-03 times a 400 ms multi-press from `readAt`. The device type `home.Clock` has the same name as the service.
- **Example.** `scheduleRepeating` cannot align to a wall minute, so "06:30" rules can miss their minute.
- **Options.** A) Add `WallClock { nowEpochMs() }` to 07 (injected, `FakeWallClock` in tests, one named place may call `Date.now()`), `scheduleAtWall`, and `setTimeout/clearTimeout` (or an adapter for wolf-ism8). Rule: durations use `Clock`, calendar and wire stamps use `WallClock`, never compare. Wire `timestamp` = epoch milliseconds. Rename `home.Clock` to `home.TimeOfDay`. B) Each doc reads `Date.now()` under an exception list; add `readAtMs`. **Recommend A.**
- **Docs to edit.** 07 §4/§5/§6, 06 §2/§3, 12 §9, 18 §3/§5/§11, 11 §4, 13 §2, 20, 21-03, 21-13 §1.2, 22 §4.1, 28 §5.4, 30 §6/§8.2, libs/01 §5, basics/02 §4.2.
- **Owner.** M3.14. Decision: D-01, D-02 (first, they unblock others).

### T06 · Nobody turns a scan result into an event; event rate if it is done wrong
- **Severity:** blocker (design) / risk (resource)
- **Layers:** drv (hw-modbus-kit), home, msg, api, ui
- **Ids:** Z2-04, Z3-R-01, Z2-34, Z2-L6 (part)
- **Problem.** 12 §9 `startScanLoop` only calls `updateFromScan`/`markScanFailed`; `grep emit` in 12, 14, 15 finds nothing [V, I checked: 0 hits]. No Modbus value ever becomes an event. If an implementer emits per scan, `polled.readAt` changes every time, so every field fires.
- **Number.** Per-scan emit: about 319 ev/s from 60 polled fields, 455 ev/s into the home thread (3.6 % of a core at 80 µs, 18 % at 5×) [I]. One open driver view: 168 ev/s, about 34 kB/s, 124 MB/hour [I]. On-change emit: about 40 ev/s (38 are AI noise), clean 1–13 ev/s [I]. Per-event CPU (50–80 µs) is an assumption [GAP].
- **Example.** A DI at 100 ms: 10 events/s per subscribed DI [I]. Press events can also be coalesced away in the home engine if it subscribes through the dispatcher [Z2-34].
- **Options.** A) One rule in 12 §9: after each scan compare `(value members, stale)` with the last emitted, never `readAt`; a successful SET patches the cache and emits; a scan started before a write on the same block is discarded; AI/float fields get a definition-level `deadband`; test "1000 identical scans emit 0 events"; optional `limits.coalesceMs` 250 per session and address. The home engine takes `switch`/`elapsed` events in order, in process. B) driver-kit polls and emits. **Recommend A.**
- **Docs to edit.** 12 §9, 14 §8, 15 §5, 09 §3.1/§3.6, 20 §4/§5.6, 21 §1.4, 21-03 §3, 33 §6.3.
- **Owner.** M3.14. Decision: D-14.

### T07 · Channel SET cannot answer a domain error; write outcome and error map are open
- **Severity:** blocker
- **Layers:** msg, drv, api, ui
- **Ids:** Z1-04, Z1-36, Z2-16, Z2-09, Z2-L2
- **Problem.** 09 §3.6: only `RejectedPayload` and `SourceUnreachable` are recognised from `onSet` [V, re-read]. Yet 24 `rateLimited`, 26 `invalidSettings`, 27 `notManual`/`interlock`, 28 `notManual`/`notTaken` are channel SETs answered `domain-error`. The 09 sentence "a SET returns exactly what it was given" conflicts with 28 §5.2 (clamped value). A slave exception from `ModbusTransport.write*` can only become `internal-error`. A write queued in the mutex past its deadline may still be sent after the caller got `deadline-exceeded`. The UI "restores the last known value" on any failed write [V 34-03-01 §6], but `timeout`, `deadline-exceeded`, `link-down` may come after the relay switched.
- **Example.** Relay switches, answer lost, UI shows "off", user presses again.
- **Options.** A) 09 adds `DomainRefusal(kind)` thrown from `onSet` and `errorKinds` on `channel()`; "SET resolves when the driver accepted the write; a following GET shows it"; 12 §7 table (`timeout`→`timeout`, `unreachable`→`SourceUnreachable`, exception→`SetRefused`→`domain-error`); 11 §4: queued call past its deadline is removed, writes go first, mutex is FIFO; 05 §8: for SET and `mutates` CALL, `timeout`/`deadline-exceeded`/`link-down` mean "outcome unknown"; UI shows "not confirmed", disables the control, does one GET. B) Use `bad-payload` with a stable `detail` code in the three drivers (smaller, less honest). **Recommend A.** `limits: 'binding'` for watchdog/PWM/AO channels (Z2-L2 B).
- **Docs to edit.** 09 §3.1–§3.6/§3.13/§4, 05 §8, 12 §3/§5/§7, 11 §4, 24 §5.1, 26 §3, 27, 28 §5.2, 29 §7, 33 §3, 34 §3/§6, 34-03-01 §5.4/§6, 22/21-13 `method(...)` examples.
- **Owner.** M3.14. Decision: D-16, D-17.

### T08 · Cold start: one failing instance, supervision, `attach()` timing, replayed subscriptions
- **Severity:** blocker
- **Layers:** core, msg, drv, api
- **Ids:** Z1-05, Z1-11, Z2-12, Z2-13, Z3-R-11 (heartbeat part)
- **Problem.** 02 §7 makes steps 1–5 fatal; a rejecting `start()` is handled only during a reload [V]. 05 §12 uses `Promise.all`, so the first rejection aborts barrier 1. 14 §6 says "`main` itself keeps running" and cites 02 for it; 02 has no such text [V]. Every driver doc has "fatal at `configure()`" cases. After a crash nothing restarts an instance, including `api-ws` (the only UI door). Checks that need a peer run at `configure()` before any peer attached; a `configure` that waits for a peer waits for a `start` that cannot begin. A subscription replayed while the driver answers `not-ready` is lost for good [Z2-13].
- **Narrowed (part 2 check):** 02 §8 already says a rejected `configure`/`start` leaves the instance alone. The open part is what the cold-start barrier does.
- **Options.** A) 02 §7 step 6: a rejecting instance is marked `failed` + `lastError`, logged, barrier continues (`allSettled`); "fatal" is reserved for the daemon. `attach()` is the last call of `configure()`; peer-dependent checks run at first link-up and degrade. Policy `restart: on-failure`, backoff 1/2/5/10/30 s, at most 5 in 10 min, default on for apis and read-only drivers, off for actuator drivers until T03 is settled. Heartbeat every 5 s with loop lag and RSS; no answer in 15 s means `wedged`. A `SUBSCRIBE` answered `not-ready` stays in the want-list. B) Fail-stop everywhere, systemd restarts the daemon. **Recommend A** (a broken Wi-Fi sensor driver must not stop the heating).
- **Docs to edit.** 02 §7/§7.1/§8, 05 §4/§10/§12, 09 §3.10, 10 §5, 11 §4/§6, 14 §6, 15 §9, 17 §3.1, 22–28 ("fatal at configure"), 29 §3/§6.
- **Owner.** M3.14. Decision: D-11.

### T09 · No time limits on configure/start/drain/stop; `restartDaemon` can hang itself; reload result model is open
- **Severity:** major (Z3-R-12 rated risk)
- **Layers:** core, api, ui
- **Ids:** Z1-10, Z1-12, Z2-17, Z2-24, Z2-20 (deadline part), Z3-R-12, Z2-m13
- **Problem.** Both start barriers wait for every instance. One hung `configure` blocks boot; one hung `drain` blocks a reload; a client may set a 600 s deadline, so a drain can last 10 min. Only `reportFatal` has a bound (2000 ms) [V]. Stop order is undefined (`kv` could stop before its writers). `restartDaemon` has the shape of `apply` but not its "answer first" rule, so it waits for its own api to drain [Z2-17; 03 §3.1 explains it only for `apply`]. A reload can end `rejected` after `apply` said `applied`, but 34-04-04 §7 handles only `done`/`failed`. A reload that adds the first dependent leaves a driver without a listening socket. Changing only `run` or `type` is invisible to `isConfigEqual`.
- **Number.** Stop can last up to 600 s against systemd `TimeoutStopSec` 90 s [I]. `Restart=always` with no `RestartSec`/`StartLimit` loops on a start that fails [I]. Start-time budget: [GAP].
- **Options.** A) One limit per hook in `Runner`: configure/start 30 s, drain 3 s, stop 3 s, then `terminate()` and mark `failed`; whole stop 20 s; stop order apis first, drivers by in-degree, `kv`, `main` driver last. `restartDaemon` answers, then stops. Every driver always listens (Unix socket is free). A head change (`run`/`type`) forces "changed". One reload at a time, a second trigger is queued once. `config` gets `appliedRevision` and `ReloadProgress.startedAt`; UI keeps a sticky notice on `rejected`. B) Unit settings only (`RestartSec=5`, `StartLimitBurst=5`, `TimeoutStopSec=30`). **Recommend A**, and B as well (M3.15).
- **Docs to edit.** 02 §7/§7.1/§8, 03 §2.4/§3.1/§3.2/§3.3, 05 §10–§12, 29 §3, 33 §11, 34-04-04 §6–§8, 34-02-03 §7, basics/01 §3.2.2 (M3.15).
- **Owner.** M3.14 (numbers and order); unit file M3.15. Decision: D-12.

### T10 · Multi-node trust: `RemoteLink`, node key, delegation, IdP as trust root
- **Severity:** critical (S-03) / blocker only if M3 keeps node-to-node (Z2-05)
- **Layers:** node link, auth, home
- **Ids:** Z2-05, Z2-31, Z2-32, Z2-33, Z3-S-03, Z3-S-19, Z3-S-20, Z3-S-21, Z3-S-22, B-naming-004 (peer naming)
- **Problem.** 09 §3.12 says only "authenticates with the node key in the other PLC's hello". `RemoteLinkConfig` is `{ url, timeoutMs }`; `PeerArgs` is used at 30 §3.1 and defined nowhere [V]. `kapsle.delegate` belongs to the node, so any driver or plugin on that node signs as the delegating peer, keeps `actor` (can pass `l2`) and its `proof` counts as met [V 30 §11.4]. The link signs its hello for whoever answers (no expected `nodeId`, `auth_ok.sig` never verified) [I]. The node key has three homes (30 §3, §6.2, §13). The link never subscribes `$links`, so a crashed remote driver leaves frozen values and `reachable: true`. A write in flight at the drop answers `unreachable`, though it may have run.
- **Attacker and impact.** Plugin or driver on `house`: unlocks `garden`'s door as any user at `l2`. Attacker on the path (wrong `url`, rogue AP): relays `auth_required`, gets a valid signature, is `node:garden`. Compromised IdP admin: creates a group with `site` + `administer` or a delegating `node:x`. Restored or stolen node key: forges `l1` tokens [I].
- **Options.** A) Delegation only on the home driver's peer link (second principal, default `false`, `actor.level` from a peer capped at `l1`); `RemoteLinkConfig.nodeId`; `driver-auth` gets `signHello` and a `peers` reading (both `inClients:'forbidden'`); define `PeerArgs`; node key only in `auth.sqlite`, 0600; link refuses a wrong `nodeId`; link subscribes `$links`; write in flight at the drop is "outcome unknown"; rows for peers in 29 §5; per-node `site.maxPrivilege` ceiling and `sync.staleS`. B) Defer all node-to-node to M4 and delete the promises from 09 and 19 for M3. **Recommend B if the M4 plan is not close, else A.** This is a scope decision first.
- **Docs to edit.** 09 §3.12, 19 §7, 30 §3.1/§4.1/§4.3/§11, 29 §5, 33 §4/§10, 11 §4.1.
- **Owner.** M3.14 (scope) then M3.21 (M4 plan); IdP facts M3.15. Decision: D-00 (scope), D-10.

### T11 · ACL cannot carry or enforce what the docs promise (names, filtering, reserved tails)
- **Severity:** blocker (Z2-03); other parts major/medium. Disagreement noted in section 6.
- **Layers:** msg, api, auth, ui
- **Ids:** Z2-03, Z1-15, Z1-19, Z1-20, Z2-14, Z2-25, Z3-S-29, Z1-36 (part)
- **Problem.** The mark that ws-kit must read has two names: 09 §3.2/§4 prose and 29/30/33 use `inClients: 'forbidden'`, but the type blocks in 09 §3.1 and `FieldEntry.access` declare `relay?: false` [V 09 lines 28/38/48/571 vs 74–86; part 2 verified]. 33 §5 hides forbidden fields only on the request side. `$refs`, `$health`, `$subscriptions`, `$getCallProgress.<id>` have no element, so `allowed = privilege >= markOrDefault(element)` has nothing to compare [V 30 §5.3]. `returnFields:'*'` and wildcard SUBSCRIBE return sibling fields marked `manage`. A grant that grows is never pushed. The SPA is told to decide on grants it never receives (`can(address, op)`, three apps gate on "manage on this node"). "Is `auth` relayed when also a private link" has no rule for "both" (Z1-20, downgraded to major after check).
- **Attacker and impact.** Authenticated low-role user (a tenant with a flat-3 grant): lists devices and rooms of other flats via `home:$refs`; reads `manage` fields via `returnFields:'*'`; reads another session's call progress; sees `driver-auth` method names in introspection [I].
- **Options.** A) One name `inClients?: 'forbidden'` in all four type places; ws-kit strips forbidden fields from every `$introspect` before `afterIntrospect`; `beforeRequest` checks every field in `returnFields` (rewrites `'*'` to the allowed list) and every wildcard match; reserved tails need `view`; `$getCallProgress` only for the issuer; `$subscriptions` answered per session by ws-kit; `acl` hides per device and re-sends `$introspect` when grants change; `$ext.auth.me → { principal, level, grants }` for the SPA; 33 §5: a private link is not relayed unless also in `drivers:`, then minus forbidden fields; `acl` requires `auth` before it. B) Keep `relay?: false` and rename the prose; document "visibility is address-level only". **Recommend A.**
- **Docs to edit.** 09 §3.1/§3.2/§4/§7, 29 §5, 30 §5.3/§15, 33 §5/§7/§13, 32 §5, 34 §6, 34-02-03 §5, 34-04-01 §5.
- **Owner.** M3.14. Decision: D-06.

### T12 · Home authorisation: zone moves, rule consent, rule actions, `actor` type
- **Severity:** high (security) / major
- **Layers:** home, api, auth
- **Ids:** Z1-16, Z1-18, Z3-S-12, Z2-23, Z2-m37
- **Problem.** Zone methods are `administer`, but `updateRoom {zoneId}`, `updateGroup {roomId}`, `updateDevice {groupId}` are `manage`, so a flat manager can move the garage-door group into their zone [Z1-16; ACC-13 not re-verified]. A zone grant does not reach `home:manage`, so a tenant cannot read the hierarchy. Consent is asked again only when `actions` or `options` change [V 20 line 235]; changing `triggers`, `limit` or `enabled` keeps the old consent. `createRule` is `manage` and actions run in the driver without ACL, so an author without `operate` on the door can make a rule that operates it. `by?: Actor` is not `Values.actor()`, so a client could send `level:'l2'`. `Values.actor()` (06) has 3 members, `Actor` (29 §5) has 5; the generic form draws `by` for `lock`/`unlock`.
- **Attacker and impact.** Authenticated `manage` user: widens own reach, unlocks doors through a rule [I].
- **Options.** A) Assignment fields `administer` (or separate `move*`); `listHierarchy` answered by `acl` from its own copy, filtered by zone; zone id `^[a-z0-9][a-z0-9-]{0,31}$`; consent again on any change except `name`, `ruleSetId`, `enabled:false`; `createRule`/`updateRule` check the author's `operate` on every action target; `by: Values.actor()` with the full 29 §5 struct and a test that a client-sent level is never stored; `actor:true` members not drawn or shown. B) Make rule writes and zone moves `administer` outright. **Recommend A.**
- **Docs to edit.** 19 §8/§9, 20 §5/§7/§9, 06 §3/§4, 29 §5, 30 §5.2/§8.1/§8.3, 21-09 §1.2, 34 §6.
- **Owner.** M3.14. Decision: D-27.

### T13 · "Stale", "unreachable", "no value yet" and `$health` have no machine-readable form
- **Severity:** major
- **Layers:** drv, msg, home, ui
- **Ids:** Z1-32, Z1-35, Z1-37, Z2-06, Z2-07, Z2-08
- **Problem.** 12 §3 bans `polled` on a channel; a failed scan keeps the snapshot; `unreachable` is answered only before the first handshake [V]. After a pulled RS-485 cable every relay row looks live with its control enabled, and home `reachable` stays true [Z2-06]. "Stale" means four things (field in 22; last attempt failed in 12/18; not refreshed in 3 periods in 25; never a field in 21 §1.2) [V]. The generic view "knows no kind" yet must find `polled.stale` by name. `$health` shape is "the driver's own business" (05 §3); the Inspector reads "degraded" from every driver, four shapes exist, and `offline` shows green. A never-scanned block gives `false`/`0` with `readAt` 1970, against 08 §2 "never defaulted quietly to zero". `optional` is allowed only on struct members, yet 21 uses top-level `reading(Values.optional(X))`.
- **Example.** Lock shows `locked`, cover at 0 %, after the board died.
- **Options.** A) A channel GET on a failed or never-scanned block answers `unreachable` (`not-ready` before first scan); `RemoteChannel.get` rejection drives `markStale`. One `Health = { state:'online'|'degraded'|'offline'|'unknown', detail?, since? }` emitted by driver-kit; a flip also logs one line; Inspector maps `offline`. Schema annotation `status:'polled'` plus `staleWhen:'reachable'`. Glossary in 08 §2. `Values.nullable` or "no value yet = `not-ready`". B) Name convention only, written once in 06 and 34-02-02 §9.4. **Recommend A.**
- **Docs to edit.** 05 §3, 06 §2/§4, 08 §2/§4, 09 §3.4/§4, 12 §3/§5/§9/§11.1, 14 §6, 15, 16 §8, 18 §7.2, 19 §5.2, 21 §1.2, 21-13, 22, 24/25 (staleness cites), 34 §3, 34-02-02 §8/§9.4, 34-03-01 §3/§5.4, 34-04-01/02.
- **Owner.** M3.14. Decision: D-15.

### T14 · Who is calling: `Origin` on links, plugin power inside the daemon
- **Severity:** blocker (Z1-06) / high (S-15, S-16)
- **Layers:** core, msg, plugins
- **Ids:** Z1-06, Z3-S-15, Z3-S-16, Z2-20, Z3-R-20
- **Problem.** 05 §2 says "`main` stamps `Origin`", but main is on no request path (01 §2) and a link is a bare socket with no handshake (05 §11) [V]. If the caller stamps it, a plugin claims any `instanceId` and reads another `kv` namespace (10 derives the namespace from `Origin`). 04 §10: a plugin runs with the daemon's rights, no sandbox [V line 389], but the doc does not say what that reaches. Plugin code runs in places nobody chose: `inspector-*` descriptors in `api-ws`, `describe`/`validate` in the worker that holds `MainControl`, startup resolve in `main` (a `while(true){}` at import stops startup, heating down).
- **Attacker and impact.** Malicious plugin author: reads `config.secrets.yaml`, `kv.secrets.db`, `auth.sqlite` (node key, PIN hashes), connects to every driver socket and sends frames with any `origin`/`actor` (marks and `proof` live in the api, not the driver), writes the generations that `next` is promoted from [I].
- **Options.** A) The provider fixes `Origin` per connection: main hands the instance a one-time identity at spawn, the link starts with `hello { instanceKind, instanceId }`; sockets `0700`/`0600`; trust table in 04 §10 ("marks and `proof` are api-level only" in 09 §3.2); integrity check of each generation at promotion; descriptors are data (JSON); `describe`/`validate` in a throw-away worker without `MainControl`; `import()` deadline 3 s everywhere; instance code lazily imported so `main` never loads driver code. B) Second UID or `child_process` under another UID for plugin-hosting instances (real isolation, M5-sized). **Recommend A now, B later.**
- **Docs to edit.** 05 §2/§11/§12, 01 §2/§7, 10 §2, 04 §5.1/§6.2/§10, 03 §2.2/§2.5, 02 §7 step 4, 34-02-03 §7, 09 §3.2.
- **Owner.** M3.14 (rules); UID/systemd M3.15; isolation M5. Decision: D-10, D-24.

### T15 · Package install: pins the range not the bytes; can stage a boot loop; browser keeps old plugin files
- **Severity:** high (S-18) / major
- **Layers:** core, api, ui
- **Ids:** Z3-S-17, Z3-S-18, Z2-18, Z2-19, Z2-m24, Z2-m25, Z2-m27
- **Problem.** Inspect and install resolve the source separately; the proof nonce binds the range, not the integrity [V 03 §2.5, 04 §9.3; S-18]. Staging checks only that the package would be `active`, not `config check` steps 3–5, so a static entry that lost its type is fatal at next start; with `Restart=always` the daemon loops and the Inspector that holds "Roll back" is not running [Z2-18]. After `restartDaemon` the SPA reconnects but does not refetch `plugins.json`; lazy chunks 404 [Z2-19]. Browser plugin modules run with the user's whole session and no CSP [V: none stated; S-17].
- **Attacker and impact.** Maintainer takeover published between Inspect and Install is installed; a plugin module drives any call the user may make and can complete a `proofNeeded` through `ack` (valid 5 min after one honest `uv`) [I].
- **Options.** A) `installPackage` takes the report's pin `{ name, version, integrity }` and refuses `integrity-mismatch`; npm-grammar check; `expect:{sha512}` for tarballs; `breaks-config` check before staging; `kapsle plugins rollback` that works without the daemon. SPA does `location.reload()` when `kapsle` version or `plugins.json` differs after a reconnect; content key in plugin URL. CSP (`script-src 'self'`, no `unsafe-eval`); proof prompt is a host component; `ack` only for marks that list it. B) CLI rollback and start-limit note only; serve plugins `no-cache` with ETag. **Recommend A.** Registry and `npm ci` mechanics are M3.15.
- **Docs to edit.** 03 §2.5, 04 §9.2–§9.5/§10/§11, 33 §9, 30 §8.2, 34 §2/§3, 34-02-03 §5–§11, 34-04-05 §5/§6.3.
- **Owner.** M3.14 (rules), M3.15 (mechanics). Decision: D-24.

### T16 · Secrets: where plain values are stored, leaked, backed up
- **Severity:** high (security) / major
- **Layers:** core, kv, api, ui, backup
- **Ids:** Z1-22, Z1-23, Z1-24, Z2-28, Z2-m22, Z2-m11, Z3-S-20 (key home), Z3-S-25, Z3-S-26, Z3-S-27
- **Problem.** (1) The Config draft is stored as user data `app.config.draft` in the normal `kv.db`, readable at `view`, while 03 §4 promises a `sensitive` value is never read back [V 34-04-04 §6]. Console keeps 50 Recent payloads in `localStorage` and exports raw frames. (2) KV `sensitive` is half specified: `kvClient.set(key, value)` and `KvOp` have no flag; a mixed batch spans two sqlite files; the word means two things (config annotation vs KV flag). (3) 10 §7: sensitive values are "never part of a backup by default"; 03 §5.3: the tar of `/var/lib/kapsle` holds secrets "in plain text" [V both]; `auth.sqlite` is missing from the prose list. The node key is in three places. (4) "Never logged" binds `main` only; `lastError`, `Issue.message`, `log` fields and `err` stacks are readable at `view`/`manage`.
- **Attacker and impact.** Curious low-role user or any same-origin plugin reads a typed MQTT password from the RAM mirror, `-wal`, backup; a lost USB stick or NAS share holding the tar is total compromise (config secrets, Matter keys, node key, PIN hashes, TLS key) [I]. `mqtt.connect('mqtt://user:pw@host')` errors are readable at the lowest roles [I].
- **Options.** A) Staged secret values stay in browser memory only (retype after reload); Console Recent and transcript show `<hidden>` for `sensitive`/`proof` targets; clear at logout, 4401, idle. KV: `set(key, value, opts?:{sensitive})`, mixed batch refused, secrets mirrored in RAM, KV flag renamed `secret`. Backup: say plainly it is secret-bearing, `umask 077` + `age` example, `plugins/` excluded, `auth.sqlite` listed, restore rotates the node key; one home for the node key (`auth.sqlite`, 0600). Logs: one scrub in `main` (stored secret values become `•••` in `lastError`, `Issue.message`, `ReloadProgress`), pino `redact`, `fields`/`err` only for `administer`; Logs `path` must be under `/var/log/` and not resolve into `/var/lib/kapsle` or `/etc/kapsle`. B) User-data SET gets `sensitive:true` routed to `.secrets.db`; exclude `*.secrets.db` from backup and say Matter fabrics are lost on restore. **Recommend A** (a backup that cannot restore is worse).
- **Docs to edit.** 03 §4/§5.1/§5.3, 10 §3/§4/§7/§8/§9, 06 §4, 19 §6, 29 §4, 30 §3/§6.2/§11.1/§13, 34 §5, 34-04-04 §6, 34-04-06 §5/§7, 17 §7.1, 07 §3.5/§3.6.
- **Owner.** M3.14. Decision: D-21.

### T17 · `$upload`, `bytes` values, frame limits and upload memory
- **Severity:** high (S-13) / risk (R-03) / major (Z1-33)
- **Layers:** msg, api, core
- **Ids:** Z1-33, Z3-S-13, Z3-R-03, Z2-m24 (part)
- **Problem.** `Value` is JSON-like and links are "length-prefixed JSON", but `bytes` is `Uint8Array`, and `installPackage` takes a tarball up to 50 MiB; no base64 rule [V 05 §2, 06 §2]. No prefix width, `maxFrameBytes`, in-flight cap or malformed-frame rule. `$upload` "passes the hooks like any request, so the session is authenticated" (no `administer`) [V 33 line 303]. The swap works "anywhere in a payload", the ref "can be used any number of times", and the temp directory is not named [V 33 §9].
- **Number.** With base64, about 250 MiB alive in `api-ws` and 250 MiB in the main-driver worker = about 500 MiB, 49 % of 1 GB RAM [I; encoding is a GAP]. 64 sessions × 2 refs × 50 MiB = 6.25 GiB of temp files (tmpfs would be RAM) [I from V limits]. A real tarball is about 5 MB (33 §9 example 4.8 MB) [V].
- **Attacker and impact.** Any authenticated session (even `view`): fills disk or RAM; places one ref in an ordinary `SET`, multiplying 50 MiB across layers while the 1 MiB message limit never sees it [I].
- **Options.** A) Do not carry bytes over the link: pass `{ path, size, sha512 }` of a temp file under `/var/lib/kapsle/tmp` (not tmpfs). `$upload` needs `administer` when `acl` exists. Swap only where a method schema declares a `bytes` argument (v1: `inspectPackage`, `installPackage`). `upload.maxBytes` 16 MiB, `maxTotalBytes` 64 MiB, `maxRefs` 1, 60 s POST timeout. Frame: 4-byte big-endian length, `maxFrameBytes` 1 MiB, close link on a malformed frame. B) Keep bytes and state `{ "$bytes": "<base64>" }` plus the total cap. **Recommend A.**
- **Docs to edit.** 05 §2/§11, 06 §2, 01 §3, 33 §3/§9/§10/§11, 03 §2.5, 17 §7.
- **Owner.** M3.14 (rules); M3.15 for package size G. Decision: D-19.

### T18 · `api-ws` limits: pre-auth sockets, in-flight, backpressure, subscriptions
- **Severity:** high (S-14) / risk (R-04)
- **Layers:** api
- **Ids:** Z3-S-14, Z3-R-04, Z2-30 (throttle part)
- **Problem.** `maxSessions` 64 counts pre-auth sockets; hello within 10 s else 4408 [V 33 §11, 30 §9.1]. The limits table has no in-flight cap or request rate; "Responses are never replaced and count to the buffer" [V 33 §6.3]; `maxMessageBytes` limits only what the client sends; `maxSubscriptions` 10 000 per session; HTTP layer has no stated header/body limits [GAP].
- **Number.** At limits about 6 MB per session × 64 = 384 MB, 38 % of 1 GB [I]. A client that never reads `GET home:$introspect` (74 kB) at an assumed 500 answers/s fills 1.1 GB inside `stallMs` 30 s [I; rate is a GAP]. 10^6 pending requests about 400 MB [I]. 64 idle upgrades hold 10 s each and lock the admin and peer links out [I].
- **Attacker and impact.** Unauthenticated LAN script (no `Origin` needed): home UI and peer links lost; remote outputs left unattended (see T03) [I]. `s-authz-003` rated medium, `s-edge-009` high; I keep high (Z3 part check).
- **Options.** A) Separate pre-auth pool (8 total, 2 per source IP, 5 s) and `maxSessions` counts `auth_ok` sessions only; reserve 8 slots for authenticated `node:` sessions; above `highWaterBytes` stop reading and close 4429 after 10 s; `maxInFlight` 64 (`too-many-requests`); `maxSubscriptions` 2 000 (Inspector uses about 90); HTTP: 10 s header/request timeout, 64 KiB body cap on extension routes and `/setup`, 128 connections; jittered link backoff 5 s to 5 min. B) Numbers in the doc only. **Recommend A.**
- **Docs to edit.** 33 §2/§6/§8/§11, 30 §9.1/§7.3, 29 §3.
- **Owner.** M3.14. Decision: D-20.

### T19 · Subscription semantics: `seq` scope, first value, patterns, shared handlers
- **Severity:** major (Z3-R-05 rated risk)
- **Layers:** msg, api, ui, home
- **Ids:** Z1-34, Z2-15, Z2-L6, Z3-R-05, Z2-m04
- **Problem.** `seq` is "per driver" in 05 §2, "per address" in §7.1, and restarts after a driver returns; 33 says "higher is newer", so a client that drops lower values loses everything after a restart [V]. `subscribe` delivers no first value. 05: "subscribing an address already active replaces its handler"; 19 §5.2 runs one `watchDevice` per bound source (about 150 in the reference) [V]. 09 §3.7: a bare device tail without `@` answers `unknown-address` to GET unless `returnFields` is used, but 33 §6.2 sends its own GET after each SUBSCRIBE. `$links` down can be replaced by a later `up` through coalescing. 21 uses `seq` for button events with another meaning.
- **Number.** 150 `watchDevice` calls on a few `$introspect` addresses: only the last handler survives, or 150 × about 30 KB = 4.5 MB full GETs at boot [I].
- **Options.** A) `seq` per (provider, address, subscription); an event without `seq`, or `$links` up, starts a new order; `subscribe` delivers the current value first; one wire SUBSCRIBE per address per instance, handlers are a list; `followIntrospection` shared by all `watchDevice` of that driver (4–6 GETs, not 150); `$links` never coalesced across a down; add `subscription-ended` event; the api reads concrete addresses listed in the SUBSCRIBE answer; rename 21's counter `n`. B) Minimal; clients re-GET. **Recommend A.**
- **Docs to edit.** 05 §2/§4/§6/§7, 09 §3.7/§3.11/§6, 19 §2.2/§5.2, 21 §1.4, 29 §6/§7, 33 §4/§6.
- **Owner.** M3.14. Decision: D-18.

### T20 · Sessions, close codes, renewal, PIN and credential policy
- **Severity:** high (S-09, S-10, S-11, S-28) / major
- **Layers:** auth, api, ui
- **Ids:** Z1-21, Z2-21, Z2-30, Z3-S-09, Z3-S-10, Z3-S-11, Z3-S-21 (staleness), Z3-S-28, Z2-m10, Z2-m42
- **Problem.** A browser holds only an HttpOnly cookie, yet the socket closes at `exp`+30 s unless a new token is sent in-band; no `/auth/refresh` route exists [V 30 §6.2]. The SPA maps only 4401; 4403 reconnects forever, 4426 loops. 33 has the client hello first, 30 sends `auth_required` first. With `driver-auth` down new connections are "refused" with no code. 34-02-01 §9 promises sessions, passkeys, PIN and logout; 30 has no routes for them. PIN: "counted per source and across the site, with growing delays" (30 line 293) has no numbers and replicas are read-only, so no site counter exists [V; I].
- **Number.** A 6-digit PIN with no user name: p = users/10^6 per guess [I]. Offline: 10^6 candidates at an assumed 0.1 s per Argon2id hash = about 28 h on one core [I; hash time on the Patron is a GAP].
- **Attacker and impact.** LAN host guesses PINs or locks all PIN users out; holder of a replica or backup brute-forces PIN hashes offline and opens doors on every node; thief with an unlocked phone adds a finger as a step-up key [I].
- **Options.** A) Cookie sockets get `exp` = session end (no renewal), one sequence in 33 §2, `driver-auth` down is 1013 and `/auth/*` 503, close-code table in 34 §3 (4401/4410 login, 4403 sign-out, 4426 reload SPA, 4429/1001/1011 reconnect, 4400 stop). PIN numbers: per node and per source 5 failures = 1 min doubling to 1 h; delay before hashing; one PIN check in flight per node; PIN login at most `operate`; node-local pepper before Argon2id; at least 8 digits for `administer` and lock proofs. Key registration needs `l2` or an old key's signature. Enrol code at least 8 characters, 5 attempts. One audit record per proof. Table of `/auth/*` routes. B) Ship only login/callback/logout in M3, mark the rest M5; document the 5-minute IdP revocation window. **Recommend A for throttle, caps, close codes; B acceptable for self-service routes.**
- **Docs to edit.** 30 §3.3/§4.2/§6/§7/§8.2/§9.1/§10/§13, 33 §2/§11, 34 §3/§4.4, 34-02-01 §9, 34-02-03 §4/§8, 34-04-05 §6.1.
- **Owner.** M3.14; Argon2id parameters and certificates M3.15; passkey routes and shell app M5 (31); PIN uniqueness M5. Decision: D-08, D-09.

### T21 · Wear: saves at debounce pace, budgets as bare counts, restart loops, eMMC
- **Severity:** risk (R-02, R-13) / watch (R-14) / major (Z1-29)
- **Layers:** home, drv, kv
- **Ids:** Z1-29, Z3-R-02, Z3-R-13, Z3-R-14
- **Problem.** `thermal-valve-from-output` saves `{ closedForS }` "at the debounce's pace" (21-08 line 173, verified) and 19 says "at most every 5 s" [V]. 24/26 keep "rolling 24 h" counts as a bare number saved every 10 min; after a restart the window is unknowable [V 26 line 244, 24 line 58]. 10 §9 calls "sqlite first, then mirror, then answer" the whole durability story, but journal mode and `synchronous` are not stated [GAP]. Nobody reads the Unipi "erase cycles used [%]" register (research/06 §2.4).
- **Number.** Valve: 86 400 / 5 = 17 280 commits/day ≈ 270 MiB/day per valve, 9× the rest of the system [I; 16 KiB per commit assumed, unmeasured]. Baseline KV + auth: ≈ 59 MiB/day ≈ 21 GiB/year ≈ 2.6 full-device rewrites a year [I]. Restart loop: up to 8 640 switches per relay per day against a budget of 40 (216×) [I]. Budget arithmetic itself is right: 6 000/season ⇒ 16 years [V]. eMMC endurance, fsync latency: [GAP].
- **Options.** A) Save floor for continuously changing state (60 s, or 10 min plus stop/drain); persist the start time or absolute end instead of a counter. Budgets: persist the last ≤ 40 switch timestamps per relay and ≤ 48 write timestamps per ISM8 datapoint, saved on change and on stop; after a start without a record assume the day's budget used. State the pragmas in 10 §6. Add `storage.wear` to 17 §4 with an Issue at 80 %. Save counters only when changed. B) Read register 4000 after 30 days on the test PLC before changing anything. **Recommend A, and B as the measurement.**
- **Docs to edit.** 19 §3, 21-05 §3, 21-06 §3.5, 21-08 §3.2, 24 §2/§5.2, 26 §3/§5.2/§5.4/§7, 28 §5.4, 10 §6/§9, 17 §4, 22 §7, 30 §6.2.
- **Owner.** M3.14 (rules); measurement on test PLC: new task (M3.15 hardware facts). Decision: D-22.

### T22 · Bus drivers: DALI queue, Modbus line timeouts and handshake wiring, ISM8 constants and server
- **Severity:** blocker (Z1-08, Z1-09) / risk (R-07, R-08) / high (S-23)
- **Layers:** drv (hw), home
- **Ids:** Z1-08, Z1-09, Z1-30, Z2-L1, Z3-R-07, Z3-R-08, Z3-R-17, Z3-S-23
- **Problem.** (DALI) Client SETs, status poll, a 5 Hz `up`/`down` loop, start-up re-push of up to 64 gear, commissioning and raw `send` all call `DaliController.send` with no queue, priority or in-flight limit [V, checked: 18 has none]. (Modbus) The line mutex is FIFO; defaults for timeout, retries, breaker are not in any doc [GAP]. 14 §6/15 §9 say a unit whose handshake failed "stays registered" but `bindDefinition()` runs only after the handshake. Who calls `attach()` for `createHwModbusKit(kit)` is unnamed. (ISM8) libs/01 §2 has `10 20 F0 80`, header `07`, `F0 10`; research/19 has `06 20 F0 80`, `04`, `F0 06` [V, both read]. The doc's test vector carries command `05` but expects `command: 3`. `host?` defaults to all interfaces and `allow?` absent means any; a new allowed connection closes the old session (`replaced`) [V libs/01 §6].
- **Number.** DALI: one frame about 25 ms incl. gap [I; the doc says only "~1200 bps"]; 4 ramping lights = 100 % bus; startup re-push 20 gear 12–13 s, 64 gear 38–42 s [I]. Modbus: one dead unit costs 1000 ms × 3 = 3 s per request against 11.9 ms healthy (≈ 250×) [I on assumed defaults]; reference bus 19.9 % load [I on V formula]. 15 §5 check "cycle < 25 % of MWD" passes at 68.6 % load [I].
- **Attacker and impact.** A LAN host replaces the real ISM, forges the outdoor temperature (heating lockouts in 21-10), and makes 26 spend the 48 writes/day budget into its own socket [I].
- **Options.** DALI A) one FIFO per bus (priorities commissioning > SET > poll; one frame in flight; max backlog; `sendTwice` inside the controller; `up`/`down` bounded by count and deadline); use the gear's own `fadeTime`; re-push configuration only, never `intensity`. Modbus A) numbers in 11 §4 (unit timeout = 5 × nominal transaction + 50 ms; open breaker after 2 failures; probe every 5 s); bind all devices first and gate handlers (`unreachable` until handshake); `createHwModbusKit(ctx, tx)` exposes `attach()`; check both `cycle < 25 % × MWD` and `load < 50 %`. ISM8 A) re-derive constants and test vector from the research captures; refuse non-loopback `host` without `allow`; a second IP does not replace a live session; plausibility range on `outdoor`. B for each: document the limit only. **Recommend A for all three.** ISM8 constants: confirm which side is right (D-26).
- **Docs to edit.** 18 §3/§5/§9.3/§10/§11, 11 §2/§4, 12 §10/§13, 14 §3/§5/§6/§10, 15 §2/§3/§5/§9, libs/01 §2/§6, 24 §2/§4/§8, 16 §7.
- **Owner.** M3.14; ISM8 library repo `wolf-ism8` placement and Foxtron layout M3.15; unit-test hardware M3.17. Decision: D-26.

### T23 · Config and value contracts a coder has to guess
- **Severity:** major
- **Layers:** core, msg, drv
- **Ids:** Z1-31, Z1-35, Z1-36 (part not in T07/T11), B-config-012 (row in section 5)
- **Problem.** Checks for duplicates and ranges are `rules` at parse time in 14/15/16 (Inspector `validate` answers `invalid`) but "fatal at `configure()`" in 22/24–28, after `apply` stopped the old instance [V]. `ModbusTransportConfig` exists only as a TS union and is re-declared with different `min`; 22/27 use untagged unions that 06 cannot express. Key names drift: `baud` vs `baudRate`, `unit` vs `unitId`, flat `host/port` vs `listen`. `scaler`: does `decode` scale, are `min/max` raw or scaled? Array limits mean nothing (no `minLength`). Limits are advisory, so for virtual devices nobody enforces them.
- **Options.** A) One rule: config-only checks are `rules`/`min`/`max`; `configure()` rejects only for things that need the world; export `ModbusTransportValues`/`LineTransportValues`; tagged unions only; one name per key; optional `validate(settings)` hook; `Values.address()` contributes its driver id to the links; wire carries the engineering value, `scaler` is descriptive, `min/max/unit` in wire units; add `minLength`; `limits:'binding'` stated for 19/20 methods. B) Fix per doc, no rule. **Recommend A.**
- **Docs to edit.** 02 §6/§7/§9, 06 §2–§5, 08 §2, 11 §4, 13, 14 §2, 15 §2, 16 §2, 18 §2, 19 §8, 22–28 §2, 21-06/10/12, 34-04-04 §4.2.
- **Owner.** M3.14. Decision: D-15 (shared), D-25.

### T24 · Home engine and device edge cases
- **Severity:** major
- **Layers:** home
- **Ids:** Z1-37 (part), Z1-38, Z1-39, Z2-34, Z3-R-16, Z3-R-18
- **Problem.** "First value is the baseline" is undefined for re-bound devices, remote reconnect or a late source: a real press can be swallowed [Z1-39]. A rule on `06:30` misses its minute if the tick is coalesced. A double press makes six events and two quick double presses exceed `{10 runs / 1000 ms}`. 19 says `reachable` needs every source; 21-10/21-04 say "one lost sensor is left out". Two devices may share one writable relay. Import is automatic and of "every device that is `exposed`, of any origin" [V 19 line 445]; A↔B imports each other's. Rule `run` deadline of 100 ms cannot stop synchronous code.
- **Number.** Two PLCs importing each other add about 120 devices per round [I, unmeasured; downgraded to watch]. `listDevices` at 120 devices about 150 KB, 500 devices about 600 KB [I]. A 3 600 s median on a 10 Hz source = 36 000 samples ≈ 3–6 % of a core [I]. 40 rules: 1.3 runs/s idle, ceiling 400 runs/s ≈ 4 % [I].
- **Options.** A) Baseline retaken only at rule start and re-bind/reconnect; time rules fire when `now ≥ time` and not yet fired today; `partial:true` role flag; a writable source belongs to one device (`in-use`); import skips devices whose `origin` is `remote`; caps (500 devices, 200 rules, names ≤ 64); `ctx.whenRulesReady()`; deadline "checked after `run` returns"; `smoothingS` max 600; button rule default limit raised. B) Leave to rule authors and admins. **Recommend A.**
- **Docs to edit.** 19 §2–§9, 20 §2.1/§3/§5, 21 §1, 21-03/04/05/07/10/13, 22 §6.
- **Owner.** M3.14; Home config UI M5.3. Decision: D-27.

### T25 · Limits that are not stated: KV, user data, logs, system driver, process memory, introspection, browser
- **Severity:** risk (R-06, R-09, R-10, R-11) / watch (R-15, R-19, R-20) / major (Z1-25, Z1-26, Z1-40)
- **Layers:** kv, system, core, api, ui
- **Ids:** Z1-25, Z1-26, Z1-40, Z2-29, Z2-L5, Z3-R-06, Z3-R-09, Z3-R-10, Z3-R-11, Z3-R-15, Z3-R-19, Z3-R-20, Z3-S-30
- **Problem and numbers.**
  - KV: "no eviction, because everything stays resident" [V 10 line 97] and "metadata only", but 22 stores a 72 h ring and about 50 KB forecast, and 19/20/24/26/27 store counters and state. No cap on key, value, keys per namespace. A `view` session can set distinct 64 KiB keys: 1 GB gone in about 15 s at an assumed 1 000 SET/s [I]. User-data key `a.b` + `c` equals `a` + `b.c` [Z2-29]. Today's live data about 0.4–2 MB [I].
  - Logs: a device polled once a second and down logs 86 400 lines/day ≈ 52 MB/day in the journal; `trace` ≈ 1 GB/day [I]. No logrotate stanza, no journald cap [V: none stated].
  - Overview "Recent problems": up to 250 000 lines (50 MB retained) parsed every 10 s per open tab on a healthy PLC [I].
  - Process: 14 workers = 112 MB (11 %) on the doc's "3 MB per instance" [V 01 §3, no table behind it] or 430 MB (42 %) pessimistic (40 MB base + 20 MB per worker) [I]. No `resourceLimits`, no liveness [GAP].
  - Introspection: about 170 kB per tab per (re)connect, 570 kB for 3 tabs [I]. Browser: Console worst 75–200 MB [I]; 64 forgotten Logs tabs = 32 journal reads/s [I].
  - System driver: `kind: journal` needs `journalctl` but §8 forbids a spawned child and §10 tests that none is spawned [V; Z1-40 downgraded from blocker, file sources work]. `load` interval unwritten.
  - Web hardening (headers, extension routes, public `plugins.json`, mDNS TXT) not stated [Z3-S-30, medium].
- **Options.** A) KV: value ≤ 256 KiB, key ≤ 256 B, ≤ 10 000 keys per namespace (`bad-payload` / `limit-exceeded`), Inspector user data ≤ 64 keys and 256 KiB per user, `kv:purge(namespace)` on instance removal, `keepRevisions` max 200, WAL pragmas, key-prefix table; reword 10 §1/§8 ("durable driver state too"); id charset `[a-z0-9-]{1,64}` for user ids. Logs: log a state change once, repeat at most every 10 min with a count; ship `logrotate` and `journald.conf.d` (M3.15). Overview: `LogQuery.maxScan` 20 000 and `since: cursor`. Process: measured RSS table, `resourceLimits.maxOldGenerationSizeMb` per worker, heartbeat (T08). Journal: one named exec exception for `journalctl --output=json` with a deadline, or drop `kind: journal` for v1. Introspection: subscribe per view, `sessionStorage` copy, `GET $introspect { since }` on reconnect. Browser: 8 MiB cap on Console text; pollers only while page visible; `load.intervalMs` 5 000. Web: header table, `/x/<id>/` extension routes, `mdns:false` without `auth`. B) Document numbers only and measure. **Recommend A.**
- **Docs to edit.** 10 §1/§3/§6/§8/§9, 07 §3.2, 17 §3–§8, 01 §3, 34 §5, 34-04-01/03/06, 32 §3/§5, 33 §7/§8, 03 §2.3.
- **Owner.** M3.14 (rules); shipped logrotate/journald/unit files M3.15; measurements: new task. Decision: D-23, D-28, D-30.

---

## 3. Decisions for Tomas

Order: an earlier decision unblocks the later ones. Answer top to bottom. "rec" = my recommendation. "Needs" = which earlier decision it depends on.

**Scope and foundations**
- [ ] **D-00 Is node-to-node (`RemoteLink`, node keys, delegation) part of M3?** A) Yes, fix T10 now. B) No, defer to M4, remove the promises from 09 §3.12 and 19 §7 (rec B unless M4 starts soon). Example: if B, "PLC `garden` opens a link to `house`" is out of M3; Z2-05 and Z2-31..33 become M3.21 input.
- [ ] **D-01 Clock model.** A) Add `WallClock` (epoch ms, injected, one named place may call `Date.now()`) + `scheduleAtWall` + `setTimeout` adapter (rec). B) Allow `Date.now()` under an exception list. Example: token `exp` and almanac "06:30" both need A.
- [ ] **D-02 Wire timestamp unit and `scaler` domain.** Needs D-01. A) `timestamp` = epoch milliseconds; wire carries the engineering value, `scaler` is descriptive (rec). B) Keep seconds, add `readAtMs`. Example: a 400 ms multi-press cannot be measured in whole seconds.

**Edge, access, auth**
- [ ] **D-03 What `/setup` creates.** A) `driver-auth` + `auth` + `acl` + first admin; ws-kit refuses `drivers` ≠ `[]` without `acl`; bootstrap closes only when a ws api is `running` (rec). B) Open setup mode, loopback only, setup token, 15 min. Example: J1 must end with "you can log in".
- [ ] **D-04 TLS rule when there is no certificate.** Needs D-03. A) `auth` refuses to start without TLS, loopback or trusted proxy; PIN/password routes refuse non-TLS (rec). B) Allow plain with `allowInsecure` and a permanent banner. Example: a `Secure` cookie on `http://192.168.1.5` is not stored, so login fails today.
- [ ] **D-05 Marks table.** A) One table in 08/09: raw and maintenance methods `administer`; `restartDaemon` and package methods `administer` + `proof`; claimed outputs refuse other origins (rec). B) Fix `restartDaemon` only. Example: an `operate` user must not be able to write `ONB:2.unipi.ro.04` when a door template owns it. Also decide: "a channel SET never confirms; `safe:true` skips confirm" (Z2-26 A).
- [ ] **D-06 ACL names and filtering.** A) `inClients` everywhere; strip forbidden fields from introspection; check `returnFields` and wildcards; reserved tails need `view`; `acl` re-sends on grant change (rec). B) Address-level visibility only, documented.
- [ ] **D-07 Proof wire shape.** Needs D-06 (names), D-01 (`exp`). A) `proof?` on `WireRequest`, `proofNeeded` arm on the refusal, `argsHash` canonical form, types defined in 30 (rec). B) Separate proof message type.
- [ ] **D-08 Proof strength and PIN policy.** Needs D-07. A) `proof: true | 'uv'`; `main` methods need `uv`; PIN at most `operate` login; PIN numbers (5 failures = 1 min, doubling to 1 h); pepper; 8 digits for `administer` (rec). B) PIN everywhere, rely on throttle only. Example: a guessed PIN must not install a package.
- [ ] **D-09 Session lifetime and close codes.** Needs D-03, D-04. A) Cookie socket `exp` = session end, close-code table in 34 §3, `driver-auth` down = 1013 (rec). B) `POST /auth/token` mints tokens from the cookie.
- [ ] **D-10 Link identity.** A) Provider fixes `Origin` per connection (one-time identity at spawn, `hello`, sockets 0700/0600) (rec). B) Trust the sender and document "no isolation between modules".

**Lifecycle and safety**
- [ ] **D-11 Cold-start failure policy.** A) Rejecting instance = `failed`, others continue; supervision `on-failure` with backoff, default on for apis/read-only drivers, off for actuators (rec). B) Any rejection stops the daemon.
- [ ] **D-12 Deadlines and stop.** Needs D-11. A) configure/start 30 s, drain/stop 3 s, whole stop 20 s, stop order apis first / `kv` last; `restartDaemon` answers first; one reload at a time (rec). B) Systemd unit settings only.
- [ ] **D-13 Safe outputs on stop/restart/crash/link loss.** Needs D-11, D-12. A) `safeOutputs` in `stop()`; watchdog enabled by default with a named heartbeat owner; strike off-write retried; remote output lease; "instance start" wording (rec). B) Commissioning text only. Example: "kill the daemon, relays must drop".

**Messaging and values**
- [ ] **D-14 Scan-to-event rule.** A) Compare `(value members, stale)` after each scan, never `readAt`; successful SET patches the cache (rec). B) driver-kit polls and emits.
- [ ] **D-15 Unreachable, stale, health, no value.** Needs D-14. A) channel on failed block answers `unreachable`; one `Health` type; `status:'polled'` annotation; `Values.nullable` or `not-ready` for "no value yet"; config checks as `rules` (rec). B) Naming convention only.
- [ ] **D-16 Channel SET refusals.** A) `DomainRefusal(kind)` from `onSet` + `errorKinds` on `channel()`; "SET resolves when accepted" (rec). B) `bad-payload` with a stable `detail`. C) Turn the refusing fields into methods.
- [ ] **D-17 Outcome unknown.** Needs D-16. A) For SET and `mutates` CALL, `timeout`/`deadline-exceeded`/`link-down` mean "outcome unknown"; UI shows "not confirmed", does one GET (rec). B) UI text only.
- [ ] **D-18 Subscription semantics.** A) `seq` per (provider, address, subscription); first value on subscribe; shared handlers; `$links` never coalesced across a down (rec). B) Clients re-GET.

**Data, storage, limits**
- [ ] **D-19 Bytes and upload.** A) Pass a temp-file path + sha512, not bytes; `$upload` is `administer`; caps 16 MiB / 64 MiB (rec). B) base64 `$bytes` plus total cap.
- [ ] **D-20 `api-ws` limits.** A) Separate pre-auth pool, `maxInFlight` 64, backpressure close 4429, `maxSubscriptions` 2 000, HTTP limits (rec). B) Numbers in the doc only.
- [ ] **D-21 Secrets.** A) Draft secrets in browser memory only; KV `sensitive` flag; backup is secret-bearing and says so; node key only in `auth.sqlite`; one scrub in `main` for logs (rec). B) Secret route for user data; exclude `*.secrets.db` from backup.
- [ ] **D-22 Wear.** A) Save floor 60 s for continuous state; budgets as timestamps; after a start with no record assume the budget used (rec). B) Measure the eMMC counter first.
- [ ] **D-23 KV limits.** A) value ≤ 256 KiB, ≤ 10 000 keys per namespace, user data ≤ 64 keys / 256 KiB, purge on removal; reword "metadata only" (rec). B) Inspector caps only; move rings to their own file.

**Plugins, contracts, bus, home, names**
- [ ] **D-24 Plugin trust and install.** Needs D-10. A) Write the reach table in 04 §10; descriptors as data; `import()` deadline; install by pin `{version, integrity}`; CSP (rec). B) Second UID or iframes (M5-sized).
- [ ] **D-25 Config checks stage.** Needs D-15. A) Config-only checks are `rules`; `configure()` rejects only for things that need the world; tagged unions; one key name (rec). B) Per doc.
- [ ] **D-26 Bus drivers.** A) DALI FIFO per bus in the controller; Modbus numbers in 11 §4; ISM8 constants re-derived from research/19 (confirm which side is right on hardware); ISM8 server refuses open `host` without `allow` (rec). B) Document only.
- [ ] **D-27 Home.** Needs D-05, D-06, D-15. A) Zone moves and rule consent as in T12; baseline/partial/import rules as in T24 (rec). B) Say it is the admin's duty.
- [ ] **D-28 System driver `journal` kind.** A) One named exec exception (`journalctl --output=json`, deadline) (rec). B) Drop `kind: journal` for v1 and read the file only.
- [ ] **D-29 Naming cleanup.** A) `evok` to `kapsle` in wire names (`_evok._tcp`, `X-Evok-Upload`, `evok/…`, `evok.*`); heating `zone` to `loop`; relay `group` to `bank`; auth `level` to `assurance`; log line gets `instanceKind`; `RemoteRecord.id` = peer `nodeId` (rec). B) Leave and add a glossary. Do this last; it touches many docs.
- [ ] **D-30 Resource numbers.** A) Write the measured RSS table, `memoryMb` per worker, `load.intervalMs` 5 000, Console 8 MiB cap, pollers only when visible (rec, after measuring). B) Document the current estimates with [I] tags.

---

## 4. Out of scope findings, grouped by owner task

Not ranked and not counted in the themes. Source ids in brackets.

**M3.15 (packages, install path, TLS files, hardware and IdP facts)**
- Plugin roots and bootstrap: `config check` uses `next`, duplicate package in two roots, `locked` without `packages`, `plugins sync` hash compare, unquoted versions, drift on reload, npm deadline, `plugins.json` timing [C-core-015..020, 025, 027, B-config-015/017/020, L-021, C-ui-029]; package promotion vs `.lock` of `plugins sync` [F-plugin-008]; where `inspector` gets the plugin version [F-plugin-009]; package named `install` collides with a route; immutable cache of a reinstalled version [C-ui-033/034].
- `npm` on the PLC: spawn arguments, `--cache`, `npm ci` against the generation's lock, registry pinning, how the host copy of `@kapsle/*` is found, G = size of a generation [R-PROC-013, plug-009/010/020]. User root ownership and promotion, integrity of generations [plug-006].
- Systemd unit: `MemoryMax=`, `TimeoutStopSec`, `RestartSec`, `StartLimitBurst`, `ProtectSystem=strict`, `NoNewPrivileges`, `PrivateTmp` [R-PROC-004/009/010]; `Type=notify` and `/health` readiness [F-boot-015]; journal group for the service user [F-DIAG-18]; `logrotate` and `journald.conf.d` files shipped with the package [R-sto-007].
- TLS: where an api's key and certificate live (files only), certificate acquisition, key-file modes and reload [P-04, C-api-030, nodes-018, F-007 TLS part]. Node key rotation as one attribute [C-api-038].
- Hardware and IdP facts: Patron core count, clock, eMMC write speed and endurance (TBW), fsync latency, Argon2id cost on the Patron, whether `unipitcp` accepts more than one TCP client (14 §9), Foxtron ASCII layout [C-bus-042], owserver client library [C-bus-009], `ES256`/DPoP/passkey formats [C-api-008/033], one read-only IdP service account.
- Package list and namespaces: one package with several names, three kind namespaces [B-naming-009].
- `wolf-ism8` repo placement: DP53 debounce, `readAll` trigger, `allow` default, `fetchInfo` timeout [C-bus-072..078].

**M3.16 / M3.17 / M3.21**
- M3.17 (Modbus simulator): sockets and breaker numbers from T22 give it test targets; unit-test hardware.
- M3.21 (M4 plan): if D-00 = B, all of T10 moves here; second-node switcher and URL source for the Inspector [F-nodes F-16].

**M5 (23 2N, 31 shell app, 35 Home API, 36 Home UI, 37 Matter bridge, PIN uniqueness, main plugins, driver views)**
- 2N: `lock-from-2n` hands `by` to the 2N, and the 2N's own HTTP API is not mediated by kapsle [phys-032]; realm mapping of `idp` for 2N [nodes-006]; `kapsle.pin` stored clear in the IdP for the 2N sync [authz-024].
- 31 shell app: passkey registration routes and K/B removal [C-api-007, F-008]; `client:<id>` kiosk key hello and shell refresh token [F-auth F-021]; mDNS node list and fingerprint on screen [nodes-017, edge-015]; shell/`argsHash` interoperability [C-api-008/033].
- PIN uniqueness across the site and PIN length as a product rule [C-api-009/010, nodes-012, sec-017] (the hash/pepper side is T20).
- 37 Matter bridge: `pairingCode` must be `sensitive` and never in a reading [C-home-033, sec-019]; fabric keys and "two live boxes with one fabric".
- 36 Home UI / M5.3: before M5.3 the generic view edits `sources`/`settings` as JSON; M4 plan must not count on a form [F-home-015].
- 35 Home API: `exposed:false` devices are ignored by 37 [Z3-R-16 interaction].
- Apartment deployment: sockets per peer on a hub node serving many flats [F-nodes F-14].
- Latent: `ref` type names no driver (no M3 module has a ref) [F-schema-017].
- Iframe-sandboxed plugin modules (T15 B) and a second UID for plugin instances (T14 B) are M5-sized.

---

## 5. Remaining issues (not in a theme)

Ids already named in a theme are not repeated unless the row adds a different point. Severity is the source severity: `major` for part 1 section C and part 2 lower majors, `minor` for the minor tables. Wave-1 coder ids (`C-`) for minors are grouped by doc.

| id | doc § | one line | severity |
|---|---|---|---|
| B-naming-004 | 19 §3/§7/§9, 30 §2/§11, 09 §3.12 | The other PLC has three names (`RemoteRecord.id`, `url`, `node:<nodeId>`); `nodeId` is also a Matter id and a hierarchy id | major |
| B-naming-006, B-naming-007, C-ui-018 | 07 §3.5, 17 §7, 03 §2.2, 05 §2, 34-04-03 | A driver and an api may share an id, but a log line has only `instanceId`; `instanceType` (05) and `kind` (03) swap meanings | major |
| B-naming-013, C-api-021 | 33 §8/§9, 30 §4.3/§12, 29 §6 | Old product name in wire names: `_evok._tcp`, `X-Evok-Upload`, `evok/<driver>/<tail>`, `evok.*` attributes | major |
| B-naming-010, ACC-17 | 19 §9, 26 §2, 30 §5.2, 09 §3.8 | `zone`, `group`, `level`, `manage` each mean 3–4 things; heating zone `flat1.living` looks like a grant zone | major |
| B-naming-002 | 26 §2/§4, 09 §3.4/§7 | Zone ids contain dots, so `zone.*` matches the wrong thing and `flat1`+`living` can clash with `flat1.living` | major |
| H-004, C-dev-050, C-hdrv-029 | 26 §4/§5.1, 21-10 §2/§3.3 | 26 sends `reason:'circuitOff'`; the home `Reason` enum has no such value | major |
| H-001, C-home-002 | 21 §1.8, 19 §2.1/§3/§10, 21-02, 21-03 | `identify` rule told four ways (lights only / `indicator` role / both) | major |
| H-007, C-dev-006 | 21 §1.7, 21-07/08/10/12 | `fault` has four shapes; `WaterValve.fault` is always present | major |
| H-005, C-hdrv-024, C-hdrv-007 | 21 §1.7, 25 §3.2, 28 §4/§5.5 | `localChange` / `externalChange { at, fields }` and two echo filters (10 s vs two polls) | major |
| H-017 | 19 §8, 20 §9, 21-07..28 | `domainErrorKind` kebab-case in management, camelCase in drivers | major |
| H-018 | 21-06/09/10/12, 22, 28 | Names with two meanings: `source` (4), `boostMin`, `filter` shape, `clearFilter`/`resetFilter` | major |
| H-012 | 19 §2.1/§2.2 | "every reading is `subscribe:true`" but `info` is not | major |
| B-config-002 | 02 §3/§7, 03 §6.1, 34 §1 J1 | What a fresh install's static file holds is not stated (`dynamicConfig:false`, bootstrap `off` ⇒ J1 cannot start) | major |
| B-config-003, B-config-004, C-core-013, C-core-014, C-core-024, C-api-022 | 03 §6.3/§7, 33 §10 | `/setup`: `urlOf` reads `listen` that may be absent; collision with an existing `ws` id; no body/time limits, no single-flight; `isWildcard` undefined | major |
| B-config-012 | 03 §5.1, 19 §2.4/§5 | Config stores no filled-in defaults; home settings store them (a changed template default never reaches existing devices) | major |
| B-config-013, C-ui-021, C-ui-022, C-ui-023 | 34-04-04 §6/§7, 03 §2.4 | `Draft` vs `Changeset` conversion, `ReloadPlan` wording, rebase mark, `rejected` phase not written | major |
| C-core-006, C-core-007 | 02 §6/§7 step 4, 03 §2.2, 01 §3/§4/§8 | Where plugin `import()` runs at cold start (in `main`'s own process vs the main-driver worker); "three placements" vs two | major |
| C-base-022, C-base-023, C-base-024, C-base-025, C-base-026, C-base-027, C-base-029, B-config-007 | 11 §2/§3/§4/§4.1/§6, 13 §2/§5 | Modbus kit: no default timeouts, retries, breaker or probe numbers; no wire limits on `count`; RX-flush subclass has no extension point; two reconnect supervisors; TCP mutex unstated; `RemoteLink` needs a `DriverKit` | major |
| C-base-060, C-base-061, C-base-062, C-base-063 | 13 §2/§5 | `write()`/`open()` failure is a throw (basics/02 says value); liveness cannot be known from bytes; no backoff numbers; `close()` while reconnecting has no abort | major |
| C-base-082, C-base-083 | 15 §5 | Bus-budget formula, thresholds and shared-line sum are missing | major |
| C-bus-001, C-bus-003, C-bus-004, C-bus-007, C-bus-008, C-bus-010, C-bus-005, C-bus-006 | 16 §4–§8, 09 §3.13 | 1-Wire: candidate list and `discover` result shape, error kinds, tail form depends on enabled count, `unreachable` threshold, throttle formula, `polled` source, ROM id format | major |
| C-bus-049, C-bus-050, C-bus-052, C-bus-056, C-bus-057, C-bus-059 | 18 §5.1/§7/§9/§10/§11 | DALI: traffic-tap decode table, `setShortAddress` order, `status` poll interval, level ranges 1–254, DAPC sequence for older gear | major |
| C-bus-058 | 18 §6, 13 §2 | DTR-powered DALI232 needs a serial control line; `LineTransport` has none | major |
| C-hdrv-022, C-hdrv-023 | 25 §2/§3/§5.1/§6.1 | MIM: "table never changes" vs extras bound later (unbind/bind); `Features` type never defined | major |
| C-hdrv-039 | 27 §6.1, 12 §11.1 | `unipi.ai` current unit (µA?) and member to read not named | major |
| C-dev-010, C-dev-014, C-dev-020, C-dev-030, C-dev-052, C-dev-054, C-dev-055, C-dev-056, C-dev-070 | 21-06 §3.2/§3.4, 21-07 §3.2, 21-08 §3.2, 21-10 §1/§3, 21-12 §3.1 | Device-template details: run time when position unknown, gust age vs `wind.at`, window `open` race, valve duty-cycle vs `state`, PI formula and period, outdoor averages after restart, `auto` mode, override end, relay-fan `percent` | major |
| C-home-003, C-home-011, C-home-016 | 19 §6/§8, 21-01 §1.3/§3.1 | Failed SET leaves the target visible?; `commission` has no deadline or cancel; `onFor` on a DALI light lost on restart | major |
| C-api-018 | 32 §5, 33 §7, 30 §5.3 | `acl.afterIntrospect` may filter the shared cached introspection in place | major |
| C-ui-003, C-ui-008, C-ui-028 | 34-04-06 §4.1, 34-03-01 §5.1/§5.4, 34-02-03 §3, 34-04-04 §4.2 | Console confirm on a listed channel SET; "only rows in view are subscribed" vs section badges and Problems filter; plugin `for` is three namespaces in one field | major |
| B-time-010, B-time-011, C-msg-003, b-msg-020 | 05 §4, 07 §6, 09 §3.12, 11 §4, 33 §11 | No default call budget at the messaging layer (three coincidental 5000s); `RemoteLink` re-bases `timeoutMs` | major |
| Z2-L3 (F-schema-018, F-config-010) | 03 §5.1; 06 §4; 34-04-04 §4.2 | The form may pin defaults into saved entries | major |
| Z2-L4 (F-schema-019, F-plugin-013) | 03 §2.3–2.4; 34-03-01 §3–4; 32 §4; 34-04-05 §8 | Info tab reads a `plugins` reading that does not exist and needs `describe` (`manage`) | major |
| Z3-S-30 (edge-008, -015..-018, -021, -022, plug-013) | 33 §7/§8, 34 §2/§4.3, 34-02-03 §7, 30 §12 | Web hardening unstated: headers, extension routes (a first extension can claim `/`), public `plugins.json`, mDNS TXT, `/health` detail, traversal tests (in T25 as a doc item; kept here as the only medium) | medium |
| authz-009, authz-010, nodes-024 (Z3 merge map, not ranked) | 30 §6, §9.1, §11.2 | Bearer token by design (say so); absolute lifetime for `administer` sessions; `time` in the hello is informational | low |
| authz-033 | 30 §9.1, 33 §11 | Login loop when `driver-auth` is down (partly covered by T20 close codes) | low |
| sec-002, sec-006 | 03 §4, 10 §7 | Two meanings of "sensitive" (rename the KV flag, in T16); an admin can send a stored secret to another host by keeping the ref and changing the target: state as a limit | medium |
| phys-015, phys-018, phys-041 | 27 §9, 28, 21-06 | Rainwater float polarity (commissioning rule); AirGENIO DCV mode; minimum interval for motor/valve outputs | medium |
| plug-021, R-PROC-005, R-fan-003 | 04 §9.2, 07 §3.2, 33 §6 | `plugins.json` write atomicity; log queue credit window; per-event cork/index | low |
| ACC-04, V-14 | 06 §3 vs 29 §5 | `Values.actor()` comment lists 3 members, `Actor` has 5; write "defined in 29 §5" | minor |
| ACC-06 | 30 §3.3, 33 §7 | `acl` without `auth` (and the reverse) undefined (covered by Z1-20 option) | minor |
| ACC-16 | 30 §11.4, 20 §7 | Delegation text does not cover a rule calling a remote lock | minor |
| ACC-03 | 30 §15 vs 33 §5 | Forbidden field answers `forbidden` (30) vs `unknown-address` (33) — use 33 | minor |
| b-msg-004, b-msg-006, b-msg-007 | 29 §8, 33 §3 | `not-subscribed` missing in the 29 §8 table; `WireError` has two `internal-error` arms; wire differences from 05 §2 list incomplete | minor |
| b-msg-008 | 33 §6.1 vs 05 §6 | "`since` in options" for `$introspect` subscribe contradicts 05 (GET only) | minor |
| b-msg-021, b-msg-022 | 33 §2, 30 §8.2, 01 §5/§6 | `client`/`session`/`origin` words reused; 01 describes an envelope 05 does not have | minor |
| B-naming-001, B-naming-003, B-naming-008, B-naming-011, B-naming-012 | 09 §7, 33 §7, 34 §5, 04 §4, 19 | Two `*` grammars; `$ext…user.<key>` grammar; `custom/` ids have no namespace; `origin` four meanings; `templateKind` is an id | minor |
| B-config-014, B-config-021, B-config-023, B-config-024 | 34-04-04 §4.2, 04 §2, 22 §6 | `kv` missing from reserved ids; "kind" overloaded; `local`/`ref`/`settings` overloaded; `masterConfig` is a cache | minor |
| B-time-009, B-time-012, B-time-013 | 30 §9.1/§13, 14/15 `rates`, 16 §2 | `time` placement; `rates` bare numbers; `intervalMs` min 1 | minor |
| P-12, P-15, P-18, P-19 | 10 §10, 19 §3, 20 §5.5, 10 §2 | `path` change copies nothing; rule-state write policy; KV key-prefix table for 19/20; second kv instance has no use | minor |
| V-15, V-16, V-18, V-19, V-20 | 21 §1.5, 24 §3, 21 §1.2, libs/01 §3, 34 §5 | Countdown unit names; `label` not `Values.text()`; `wind.source` exception; DPT 9 `7FFF` → absent; who enforces 64 KiB | minor |
| H-009, H-010, H-011, H-013, H-014, H-015, H-016, H-019, H-020, H-021 | 20 §2.1/§3, 21 §1.1/§1.2/§1.4, 21-07, 22, 26 §3 | `position.current` vs `lift`; countdown fields in default triggers; "same field" differences in 21-13; percent type rule; unit suffix list; unknown vs absent; `seq` resets at start; bundle member lookup patterns; `feedback` needed for `confirm`; hint text | minor |
| L-008, L-010, L-019, L-020, L-021, L-022, L-023 | 02 §7, 05 §12, 24 §8, 29 §3, 03 §6.1, 28 §7, 11/25 | "fatal" two meanings; pseudo-code vs 02 signatures; listener retry 24 vs 29; bootstrap links; plugin "loaded" status; stale "three placements"/"in-process"; "Raw Relay Driver" two uses | minor |
| C-core-019..C-core-032 (minor) | 02, 03, 04 | Unquoted versions; sync hash compare; missing dynamic file at first apply; `restart` of `kv`/bootstrap; `apply` answered before a rejected reload; `isWildcard`; `guard` throws vs value; enable/disable timing; file modes of dynamic/secrets files; "supervises" wording; `Buffer` vs `Uint8Array`; id length (socket path) | minor |
| C-msg-014..C-msg-052 (minor) | 05, 06, 07, 08, 09 | Clean worker exit ignored; `MessageId`/tail grammar; unknown `v` or method; progress race; `$health` answered by driver-kit?; backoff numbers; hrtime wording; log queue size; `correlationId` field; crash restart by operator; `default` on non-struct member; `Values.json` is `unknown`; change-log chatter; `removeGroup` children; `kapsleVersion` range; `resolveDeviceKind` memo; field-key grammar; "never blocks" not testable | minor |
| C-base-008..C-base-012, C-base-031, C-base-051..C-base-057, C-base-062..C-base-064, C-base-072..C-base-075, C-base-085..C-base-088 | 10, 11, 12, 13, 14, 15 | Secrets file name for non-`.db` paths; `origin.instanceType` values; `undefined` value; test for `sensitive`; `info.code` type location; unbranded `Millis`; "fresh" cache; MWD factory timeout; `ResolvedFeature` shape; `new Date(0)` as unknown; `unitLabel` language; per-driver rate names; `kind` mapping 11 vs 13; autogen `schema` mismatch; `rates` cap; 14 `ValueType` vs 15 interface; group label wording; one parity per line; binder resolve timing; EMO-R8 refs; untestable warn threshold | minor |
| C-bus-011..C-bus-018, C-bus-026, C-bus-027, C-bus-029..C-bus-034, C-bus-052, C-bus-055..C-bus-057, C-bus-059..C-bus-062 | 16, 17, 18 | 1-Wire interval default, `store` args, fingerprint, two defs per family, dependency on kv, KV layout, `reload`; system: `limit` bounds, text cap, `usedKb`, `network` source, five "devices" with two methods, log cursor after copytruncate; DALI: `$health` order, ranges, status poll, group cache from unsaved gear, fade-to-off cache | minor |
| C-dev-004, C-dev-007, C-dev-011..C-dev-017, C-dev-022..C-dev-024, C-dev-031..C-dev-034, C-dev-041..C-dev-043, C-dev-053, C-dev-057..C-dev-060, C-dev-065, C-dev-066, C-dev-071, C-dev-073..C-dev-075, C-dev-081..C-dev-083 | 21-06 … 21-13 | `Values.void` as a reading type; timestamp seconds; `stop` target; `goTo` args; `reversePauseMs`; level-2 refusals; `liftMs`; relay echo; `AccessClosure` proof; `queue` limit; pause/resume timing; relay state while daemon down; lock open-door rule; `lastOperation` without value; PI anti-windup; `boost` set; limits default; roles not `DeviceType` ids; litres from capacity; `startUp`; `boost` not saved; modes refused at save; step/period; `reachable` rules in 21-13; `DayOutlook` required fields; `Clock.now` fields | minor |
| C-hdrv-008..C-hdrv-021, C-hdrv-025..C-hdrv-028, C-hdrv-032..C-hdrv-036, C-hdrv-040..C-hdrv-042, C-hdrv-044..C-hdrv-048 | 22, 24, 25, 26, 27, 28 | `Clock` shadows 07's; errorKinds on `readAll`; `DateStr` pattern; series horizon; ring vs 15-min slots; replica `parts`; ≈ 4.8 MB/day KV write; `timeProgram` flags; label table; jump filter fields; `writes24h` format; `altMode` mapping; `modeConflict` source; write queue depth; `MimCallError` mapping; correction ranges vs 24; `relay.<zone>.<n>`; own-write detection; R6 hysteresis; baseline relays at start; pump before level known; `supply.demand` reset; `optional` as a key; register map count; standby SET; "in-process"; clamped echo; clock write source | minor |
| C-home-013, C-home-017..C-home-021, C-home-024, C-home-025, C-home-027..C-home-032, C-home-034, C-home-036..C-home-038, C-home-040..C-home-042 | 19, 20, 21-01..21-05 | Who generates ids; `onLevel` default; `restart({ms})`; "any light on"; promise cancel after 100 ms; counter vs record write order; first `reachable` emit; held button at start; setting ranges; `warnBeforeMs`; emit order at expiry; echo equality after rounding; `find` prefix; `hierarchyRev` start; rule method marks; `kapsleVersion` format; `product()` deadline; when settings are written to the source; `save` scope; `removeBundle` missing member | minor |
| C-api-022..C-api-039 (minor) | 29, 30, 32, 33 | `urlOf` vs `publicUrl`; `auth` hook list; 30 d idle/absolute; `auth_invalid` vs 4401/4410; `limits` untyped; UNSUBSCRIBE rule; `$links` seq; `access.proof` boolean vs `kinds`; `ref` format; `actor` nested; `setLang` with open subscriptions; `/upload` auth by ref only | minor |
| C-ui-007, C-ui-010..C-ui-012, C-ui-014..C-ui-016, C-ui-019, C-ui-020, C-ui-024, C-ui-025, C-ui-030..C-ui-032, C-ui-036..C-ui-039 | 34, 34-02-xx, 34-03-01, 34-04-xx | No cap on user keys; connect subscribes every `$introspect`; `driver` group with one device; meta line source; failed/stopped mapping; tone text; `<system>:info` GET vs SUBSCRIBE; Logs levels vs six; polling overlap; remove warning from `links`; backoff vs 30 s page; `fixed` app instance; deep link to a missing app; `config: unknown` casts; relative time needs a clock; 500-line cap vs line size; progress race; Console timeout clamp | minor |
| Z2-m01 (F-boot-012) | 03 §6.3; 02 §7 | name the `tls` shape in POST /setup; check `main.bootstrap` body in step 4 | minor |
| Z2-m02 (F-boot-014) | 02 §8; 05 §12 | `spawn` signature differs between 02 and the 05 sketch | minor |
| Z2-m03 (F-boot-016) | 03 §2.2 | `snapshot()` is synchronous but crosses a channel: make it a Promise | minor |
| Z2-m06 (fread-014) | 33 §6.2; 05 §8; 34-02-02 §8 | SPA shows any api read error kind as "no value" with kind in tooltip | minor |
| Z2-m07 (fread-016) | 34-03-01 §5.1, §5.4 | badge and pills cover only subscribed rows; subscribe the whole open driver | minor |
| Z2-m08 (F-write-015) | 09 §3.1, §3.7; 34-03-01 §6 | the SET echo means "accepted", not "seen on the bus" | minor |
| Z2-m12 (F-config-007) | 34-04-04 §6; 03 §2.4 | Draft keys `drivers.X` vs Changeset `drivers.set.X`: one line of conversion | minor |
| Z2-m14 (F-schema-004) | 09 §4, §6 | add `applyIntrospectionChange` to `module-sdk` | minor |
| Z2-m15 (F-schema-005) | 32 §3, §5 | `lang` restarts the followers; l10n runs on `full` and `change`, only `full` cached | minor |
| Z2-m16 (F-schema-006) | 32 §4; 09 §3.6 | add `fieldAt(introspection, tail)` helper; SET uses `setSchema ?? schema` | minor |
| Z2-m17 (F-schema-007) | 32 §4; 03 §2.3 | export `resolveSchemaText`; name which 03 members are `Values.text()` | minor |
| Z2-m18 (F-schema-008) | 34-04-06 | Console shows text as the session sees it (or opens a `lang: "*"` session) | minor |
| Z2-m19 (F-schema-009) | 34-03-01 §6; 09 §3.5 | union tag must not be a "sets at once" select; use Set… | minor |
| Z2-m20 (F-schema-013) | 06 §2; 09 §4 | `VoidSchema` and `KindEntry` carry no label/help; allow `Annotations` | minor |
| Z2-m21 (F-schema-014) | 34-03-01 §5.1; 16 §6 | a one-device group hides the user's sensor name | minor |
| Z2-m23 (F-schema-020) | 06 §4; 34-04-04 §4 | head form is the SPA's own; check nested plugin `config` against its `describe` form | minor |
| Z2-m26 (F-plugin-012) | 34 §4.1; 04 §7 | "conflict" for two `inspector-driver`s for one target is not detectable at assembly | minor |
| Z2-m28 (F-plugin-015) | 04 §5.1; 19; 20; 34-04-05 §4.2 | no home kind sets `keptOutside: true` | minor |
| Z2-m29 (F-plugin-016) | 04 §9.2; 34 §2 | two files called `plugins.json` | minor |
| Z2-m30 (F-DIAG-11) | 07 §3.2; 05 §12 | crash output lines have no `instanceId`; log `fatal` with `err` before exit | minor |
| Z2-m31 (F-DIAG-12) | 17 §7; 34-04-03 §5 | `LogLine.time` precision; follow lags above 100 lines/s: fetch again at once when a page is full | minor |
| Z2-m32 (F-DIAG-16) | 34-04-02 §5; 34-03-01 §3 | "frozen since" has no source; notifications are per tab by design | minor |
| Z2-m33 (F-DIAG-17) | 34-04-06 §5; 33 §3 | Console error line should also show `code` | minor |
| Z2-m34 (F-DIAG-19) | 03 §2.3; 07 §3.5 | a driver and an api may share an id; log line has no `kind` | minor |
| Z2-m35 (F-DIAG-21) | 33 §4; 34-04-02 §3.2 | `$links` absence ("never relayed") not covered; use `state` first | minor |
| Z2-m36 (F-home-007) | 19 §2.1, §2.2 | `info` is not `subscribe: true` although it changes at run time | minor |
| Z2-m38 (F-home-013) | 21-06 §3.2; 33 §11 | when `goTo`/`up`/`down` answer (accept vs end of run) is not said | minor |
| Z2-m40 (F-nodes F-12) | 09 §3.12; 33 §8 | `url` form (`wss://host` vs `…/ws`) differs between examples | minor |
| Z2-m41 (F-nodes F-7) | 30 §4.1, §4.3 | `kapsle.*` vs `evok.*` attribute prefix (also in Z2-05) | minor |
| Z2-m42 (F-auth F-020) | 30 §7.2 | return path after login (`next`) not carried | minor |

---

## 6. Audit limits

**What I read.** The three parts in full, the "Checked and consistent" lists of the b-/f-/r-/s- files, and `00-brief.md`. I did not read the wave-1 trait files (`w1-*`) and did not re-read the b-/f-/r-/s- findings except to settle doubts. The parts did that work.

**Not covered (by design, brief §2).** Package list and dependencies, plugin bootstrapping, `@kapsle/ui-sdk`, TLS other than files (M3.15); basics/03 and the Modbus simulator (M3.16/M3.17); the M4 plan (M3.21); M5 docs and topics (23, 31, 35, 36, 37, 34-03-02 and later); `design/simulator`, `design/test-rig`, `research/` as binding text; memo-marked sections; typos, numbering, links. Their findings are in section 4, unranked. No code was run. No hardware was touched.

**Only estimated, never measured.** Every load number tagged [I] in the themes comes from the source files. Examples: per-event CPU 50–80 µs; 16 KiB per SQLite commit; DALI frame time about 25 ms; 500 answers/s for the backpressure case; 1 000 SET/s for the KV flood; 40 MB base + 20 MB per worker RSS; hash cost 0.1 s. They must be measured before they become requirements.

**Hardware figures that are [GAP].** Patron core count and clock; eMMC endurance (TBW), fsync latency and write speed; Argon2id time on the Patron; plugin generation size G; npm install RSS on the PLC; default Modbus timeout, retry and breaker numbers; start-time budget; whether `unipitcp` accepts more than one client. The parts take 1 GB RAM and 8 GB eMMC from `research/02` §2 [V per part 3; I did not re-open that file]. DALI and 1-Wire frame times come from the standards, not from a repo doc.

**What was spot-checked.**
- By the parts: part 1 re-read 15 of 40 blocker/major issues (37 %): 13 held, 2 downgraded (Z1-20, Z1-40), 0 dropped. Part 2 re-read 11 of 34 (32 %): all kept, Z2-12 narrowed, Z2-05 blocker only for multi-node. Part 3 re-read 22 claims behind 19 of its 41 critical/high/risk issues (46 %): all held, 5 narrowed or downgraded (D1 to D5).
- By me (10 claims against the working-tree docs): Z1-01 and Z3-S-01 (03 line 328 `extensions: [{ use: 'inspector' }]`); Z1-02 and T05 (07 line 108 `now(): Millis; // monotonic; never wall-clock`); Z1-04 and T07 (09 line 317 "These two are the only thrown types the dispatcher recognizes"); Z1-09 (libs/01 lines 32/50/58 `10 20 F0 80`, `F0 10` against research/19 line 49 `06 20 F0 80`, `F0 06`); Z2-04 (no `emit` in 12, 14, 15: 0 hits in 14 and 15, none in 12); `restartDaemon` mark (03 line 110 `—`); Z3-R-02 (21-08 line 173 `closedForS` "at the debounce's pace"); Z3-R-06 (10 line 97 "no eviction"); Z2-22 (06 line 36 `timestamp` = "uint32 epoch seconds"); Z3-R-04 (33 lines 135 and 207: server sends are not limited, only 4429 after `stallMs`). All held. Combined with the parts' checks, more than 15 % of blocker/major findings were verified twice or more.
- **Not re-verified by anyone:** the minor tables; the section C short-form majors of part 1; ACC-13 (zone moves by `manage`); `unipi.sectionWatchdog` default (research/06); Argon2id parameters (30 §13 leaves them open); Z3-S-19..S-28 beyond the quoted lines; all resource arithmetic (the parts show the sums; I did not redo them); the claim that a `Secure` cookie is not stored on plain HTTP (browser behaviour [I], not a doc statement).

**Where the agents disagreed, and what I kept.**
- Z1-19 (SPA gets no grants): wave 1 said blocker, b-access said major. Kept **major** (T11). A fallback exists: refusals answer `forbidden`.
- Z1-20 (`auth` relayed?): wave 1 blocker, part 1 check downgraded to **major**.
- Z1-40 (journal kind): wave 1 blocker, downgraded to **major** (file sources work).
- Z1-36 vs Z2-03 (`inClients` vs `relay?: false`): part 1 rated it major inside a larger issue, part 2 rated it **blocker** because the introspection cannot carry the mark. I rate theme T11 blocker by the highest source, and I confirmed the doc mismatch exists in the text part 2 cites.
- `s-phys-002` critical vs `s-authz-020` high (raw methods): part 3 kept **high** inside T02; the lock-relay case is already critical in the same theme.
- `s-authz-003` medium vs `s-edge-009` high (pre-auth flood): kept **high** (T18).
- `restartDaemon` mark: 03 §2.5 says "every package write is `administer`", which can be read to cover it; 03 §2.4 table says `—`. All parts treat it as unmarked. Kept as written in T02.
- Z2-05 (RemoteLink): blocker only if M3 keeps node-to-node. That is D-00.
- R-PROC-003 (native crash takes the daemon): downgraded to a doc issue; 01 line 66 and 11 lines 263–265 state the trade-off on purpose.
- R-home-003 (import loops): downgraded from risk to watch (no measured growth).

**Severity changes I made.** None. Theme severities are the highest source severity in each theme; the themes group issues, they do not re-rate them.

**Memory.** Nothing from the user's memory store was needed for this report. Nothing new to save.
