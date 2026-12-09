# z-part-1 — wave 4 partial synthesis (z1)

Inputs: the nine `b-*.md` files (collisions) and the `## Coder findings` of the nine `w1-*.md` files. Traits, `f-*`, `r-*`, `s-*` were NOT read (other synthesis parts own them).
Docs are in `docs/dev/design/kapsle/`. Tags: [V] stated in a doc, [I] inferred, [GAP] docs silent.

Counts: 40 ranked issues (9 blocker, 31 major) · 13 items parked for M3.15+/M5 · compact minor table at the end.
Ranking: severity first, then number of docs/layers broken. Source ids are kept as written in the input files (`ACC-` = b-access, `B-config-`, `H-` = b-home, `L-` = b-lifecycle, `b-msg-`, `B-naming-`, `B-time-`, `P-` = b-persist, `V-` = b-values, `C-<cluster>-` = w1 coder findings).

Format per issue: `Z1-nn | severity | title | docs § | source ids`, then Problem, Options (recommended one marked **rec**), `decision?`.

## Verification log (spot-check against the docs, working tree)

Blocker/major issues: 40. Checked against the docs: 15 (37 %). Result: 13 hold as written, 2 downgraded (Z1-20, Z1-40), 0 dropped. One more (Z1-19) was only re-rated, not re-read.

| Check | Where I looked | Result |
|---|---|---|
| Z1-01 bootstrap api has no auth/acl | 03 §6.3 (POST body `extensions: [{ use: 'inspector' }]`), 03 §6.1 ("no auth"), 34 §2 ("With neither extension there is no login") | holds |
| Z1-02 no wall clock | 07 §4.1 `now(): Millis; // monotonic; never wall-clock`; 07 §103 "bans `Date.now()`" | holds |
| Z1-03 `readAt` from monotonic clock | 12 §9 `readAt: b ? new Date(b.at) : new Date(0)` | holds |
| Z1-04 channel SET `domain-error` | 09 §3.6 "These two are the only thrown types the dispatcher recognizes"; 24 §5.1 `rateLimited`; 27 `invalidSettings`/`notManual`/`interlock`; 28 `notManual`/`notTaken` | holds |
| Z1-05 cold start failure policy | 02 §7 (line "Every failure from step 1 through 5 … is fatal"; step 6 has no failure rule); 14 §6 claims "`main` itself keeps running" | holds |
| Z1-06 `Origin` stamping | 05 §2 "`main` stamps it" + 05 §11 "One accepted connection is one link"; 01 §2 main on no request path | holds |
| Z1-08 DALI bus serialisation | 18 (grep queue/mutex/serial/in flight/exclusive): no rule in the doc | holds |
| Z1-09 ISM8 constants | L01 §2 `10 20 F0 80` and `F0 10`, vs research/19 `06 20 F0 80`, `F0 06` (research only explains the number) | holds |
| Z1-13 `restartDaemon` has no mark | 03 §2.4 access bullet lists describe/validate/revisions/revision/apply/rollback/restart/reload only; 03 §2.5 "every package write is `administer`" | holds |
| Z1-14 raw writes at `operate` | 11 §4.1 "PLC2 needs `operate` on them"; 18 has no `access` mark | holds |
| Z1-20 `auth` relayed or not | 30 §3.1 "An api that lists `auth` in `drivers:` relays only what is not `inClients: 'forbidden'`" vs 33 §5 "not an extension's private link" | **downgraded blocker → major**: both texts can be read as consistent (private link only matters for drivers *not* in `drivers:`); the real gap is the missing rule for "both" |
| Z1-28 fail-open KV | 27 §10 "KV not reachable at start: defaults, `mode` `auto`, no lock" | holds |
| Z1-27 "daemon start" vs instance start | 26 §7 "At daemon start:" and no `reload` in 26 | holds |
| Z1-30 registered vs unbound units | 14 §6 / 15 §9 "stay registered … answer `unreachable`" vs 15 §3 "`handshake()` then `bindDefinition()` … before anything is bound for it" | holds |
| Z1-40 system driver journal | 17 §7.1 `kind: journal`; 17 §8 "never a spawned child process" | **downgraded blocker → major**: file sources work; only the `journal` kind has no mechanism, a decision with two sane options |
| Z1-19 SPA gets no grants | not re-read in full; kept **major** (b-access rated major; wave 1 said blocker). A fallback exists (refusal answers `forbidden`) | judgement, [I] |

Not verified (left as in the source): the "minor" table and the M3.15+/M5 list.

---

# A. Blockers

Z1-01 | blocker | The first WS API (made by bootstrap) has no `auth` and no `acl` | 03 §6.2/§6.3, 29 §5, 30 §3.3, 33 §7/§10, 34 §2–§4 | ACC-05, B-config-001, b-msg-019, C-core-014
Problem: 29 §5 says every message to a driver has passed an api's authentication and ACL. But `POST /setup` creates `{ type:'ws', drivers:['*','main'], extensions:[{ use:'inspector' }] }`, and 34 §2 says "with neither extension there is no login". So any LAN client of that api can call `main:apply`, `installPackage`, raw Modbus writes and door locks. 03 §6.2 even calls the pre-setup page "the only window without auth", as if the created api had auth.
Options: A) `/setup` also creates `driver-auth` (mode `local`) + `auth` + `acl` + a first local user, and ws-kit refuses `drivers:` other than `[]` without `acl`. B) Keep "open" as an explicit `trusted: true` setup mode, off by default, loopback-only, shown as a banner. **rec A** (one product behaviour, no "unsafe default" path).
decision? Y

Z1-02 | blocker | `07` time services are incomplete: no wall clock, no timers, no scheduler | 07 §4.1/§5.2, basics/02 §4.2, 22 §4.1, 21-13 §1.2, 28 §5.4, 30 §6/§8.2/§13, 20 §4/§6, 12 §9, 18 §3, 24 §4, libs/01 §5 | B-time-001, B-time-004, B-time-005, B-time-006, B-time-007, V-01, V-17, C-hdrv-003, C-hdrv-020, C-hdrv-048, C-msg-021, C-msg-022, C-home-022, C-api-014, C-bus-071, C-base-040
Problem: 07 offers only a monotonic `Clock.now()` and bans `Date.now()`. At least 14 docs need calendar time or epoch stamps: the almanac minute tick and DST (22), token `iat/exp` and 30-day sessions (30), `syncClock` to the unit (28), `Date` fields in rules and revisions (20, 03), rule consent time. `scheduleRepeating` cannot align to a wall minute; the library's `Clock` needs `setTimeout`; 12 uses an undefined `Scheduler`; the home device type `Clock` has the same name as the service.
Options: A) Add to 07: `WallClock { nowEpochMs() }` (injected, `FakeWallClock` in tests, one named place may call `Date.now()`), `scheduleAtWall(next boundary)`, and `setTimeout/clearTimeout` (or an adapter for wolf-ism8); rename the device type `home.Clock` to `home.TimeOfDay`. B) Each doc that needs wall time reads `Date.now()` under an allowed-exception list. **rec A** — one rule "durations: `Clock`; calendar and wire timestamps: `WallClock`; never compare".
decision? Y

Z1-03 | blocker | `readAt` and other wire timestamps are built from the monotonic clock, and are seconds | 12 §9, 18 §3/§5/§11, 11 §4, 13 §2, 09 §4, 06 §2, 21-03 §3, 14 §8 | B-time-002, B-time-003, V-02, V-03, V-12, V-13, C-base-021, C-base-040, C-base-055, C-bus-053
Problem: 12 §9 stores `at = clock.now()` (hrtime, arbitrary origin) and publishes `readAt: new Date(b.at)` — a date near 1970 plus uptime — as a wire `timestamp`. 18 does the same for `lastGoodAt`/`observedAt`. 11 forwards `lastSuccessAt: Millis` across a process or node boundary where it means nothing. 21-03 times a 400 ms multi-press window "from `readAt`", but `timestamp` is epoch seconds on the wire.
Options: A) Keep `Millis` inside a driver for ages; for the wire store a `wallAt` taken from `WallClock` (Z1-02) at the same moment; add a `timestampMs` format (or send an age) for the 21-03 case; delete 12's unbranded `type Millis`. B) Make `readAt` a `Millis` age field and drop it from the wire. **rec A**.
decision? Y

Z1-04 | blocker | A channel `SET` cannot answer `domain-error`, but four drivers make it do so | 09 §3.1/§3.6, 24 §5.1, 26 §3, 27 §3/§5.5/§7, 28 §3/§5.2, 21-12 §3.4, 21-11 | b-msg-001, b-msg-002, V-04, C-hdrv-001, C-hdrv-007, C-dev-072, C-hdrv-009
Problem: 09 gives `errorKinds` to `method` only, and the dispatcher recognises only `RejectedPayload` (`bad-payload`) and `SourceUnreachable` (`unreachable`) from `onSet`. 24 `rateLimited`, 26 `invalidSettings`, 27 `notManual`/`interlock`, 28 `notManual`/`notTaken` are all channel SETs answered `domain-error`. Also 09 says a SET "returns exactly what it was given" while 28 §5.2 answers the clamped value.
Options: A) 09 adds `DomainRefusal(kind)` thrown from `onSet` and `errorKinds` on `channel()`. B) The three drivers use `bad-payload` with a stable `detail` code. C) Turn the refusing fields into methods. **rec A** (smallest change, keeps UI field shape); also decide "answer = what was written" (28's reading) and fix the 09 sentence.
decision? Y

Z1-05 | blocker | Cold start: what happens when one instance's `configure()` or `start()` rejects is undefined | 02 §7 step 6/§7.1/§8, 05 §12, 14 §6, 15 §9, 22–28 ("fatal at `configure()`") | L-003, C-core-001, L-008, C-core-031
Problem: 02 §7 makes failures in steps 1–5 fatal and handles a rejecting `start()` only during a reload commit. 05 §12 uses `Promise.all`, so the first rejection aborts barrier 1 and nothing starts. 14 §6 says the opposite ("`main` itself keeps running") and cites 02 for it; 02 has no such text. Every driver doc has "fatal at `configure()`" cases, so this is the common path. "Fatal" also means two things (daemon vs instance).
Options: A) 02 §7 step 6: a rejecting instance is marked `failed` with `lastError`, logged, all others continue, its dependents see the link down; reserve "fatal" for the daemon, say "rejects `configure()`" for instances. B) Any rejection stops the daemon. **rec A** (a broken Wi-Fi sensor driver must not stop the heating).
decision? Y

Z1-06 | blocker | Who stamps `Origin`, and how a provider learns the caller | 05 §2/§11/§12, 01 §2/§7, 10 §2 | C-msg-001, C-msg-002, L-005
Problem: 05 §2 says "`main` stamps it", but main is on no request path (01 §2) and a link is a bare socket with no handshake (05 §11). If the caller's own thread stamps it, a plugin can claim any `instanceId` and read another namespace of `kv`, because 10 derives the namespace from `Origin`. Who binds the listening socket (main vs the instance) is also told two ways.
Options: A) The provider fixes `Origin` per connection: main hands the connecting instance a one-time identity at spawn, the link starts with a `hello { instanceKind, instanceId }` checked against that, and the provider ignores any `origin` in frames. B) Trust the sender (documented as "no isolation between modules"). **rec A**; and say "the instance binds its own socket; main only picks the path".
decision? Y

Z1-07 | blocker | Proof exchange is not implementable: wire shape and the `driver-auth` protocol types do not exist | 30 §3.1/§8.2/§9.1, 33 §3/§5/§7, 09 §3.2, 34-03-01 §6, 34-04-04 §7, 34-04-06 §4.1 | ACC-01, b-msg-005, C-api-001, C-api-003, C-api-004, C-ui-002, C-api-032
Problem: 30 §8.2 shows `{ "id": 8, "call": "…", "proof": {…} }` with numeric ids and a refusal `{kind:'auth', code:'proofNeeded', kinds, nonce, exp}`. 33 §3 `WireRequest` has no `call`/`proof`, string ids, and a refusal is only `{kind, code, detail?}`. In 30 §3.1 about 18 types (`Session`, `OpenArgs`, `Challenge`, `ProofArgs`, `SessionState`, …) are used and never defined. The UI docs say the proof comes "before the request", but the nonce can only come from a first refused attempt. The order hello → `auth_required` also differs (30 §9.1 vs 33 §2).
Options: A) 33 §3 adds `proof?` to `WireRequest` and `info?` to the refusal arm; 30 §8.2 example rewritten in 33's shape; 30 §3.1 gets a type block; `host.client.call` hides the "refused, prove, retry" round trip; one sequence diagram for hello/auth. B) Make proof a separate message type owned by the `auth` extension (`messageTypes`). **rec A**. Say `acl` consumes `proof`, it is never relayed.
decision? Y

Z1-08 | blocker | DALI driver: nobody serialises access to the 1200 bps bus | 18 §3/§5/§9.3/§10/§11, 13 §2 | C-bus-040, C-bus-041, C-bus-043, C-bus-051, C-bus-054
Problem: client SETs, the status poll, a 5 Hz `up`/`down` loop, the start-up re-push of up to 64 gear, commissioning and raw `send` all call `DaliController.send` with no queue, priority, in-flight limit or backlog (checked: 18 has none). `sendTwice` has no owner or gap rule. The `up`/`down` loop has no step size and runs forever if the gear is missing. Commissioning traffic is not separated from normal traffic (duplicate short addresses are possible).
Options: A) The controller owns one FIFO per bus (one frame in flight, max backlog, commissioning takes it exclusively, `sendTwice` back-to-back inside the controller, `up`/`down` loop bounded by a count and a deadline). B) Leave to each controller backend. **rec A** (plugin authors get one contract).
decision? Y

Z1-09 | blocker | wolf-ism8 frame constants differ from the research they cite | libs/01 §2 (vector, resync, `Service`), 24 | C-bus-070, C-bus-077
Problem: the lib doc has start `10 20 F0 80`, header `07`, sub-service `F0 10`; research/19 §1.1–1.2 (and its captured keepalive) has `06 20 F0 80`, `04`, `F0 06`. The doc's vector item bytes carry command `05` but the expected output says `command: 3`. A parser built from the doc will not talk to a real ISM8i. (Research is input only; I cite it to explain the numbers.)
Options: A) Re-derive constants and the test vector from the research captures and fix the doc. B) Say the doc is authoritative and re-capture on hardware first. **rec A** (a typo-class fix, but it blocks the whole of 24).
decision? Y (confirm which side is right)

---

# B. Majors — cross-cutting first

## B1. Lifecycle and process model

Z1-10 | major | No time limit on `configure`, `start`, `drain`, `stop`, and no daemon stop order | 02 §7/§8, 05 §12, 29 §3, 33 §5, 04 §6.2, 34-02-03 §7 | L-012, L-013, B-time-008, C-core-002, C-core-017, C-msg-012
Problem: both start barriers wait for all instances. One hung `configure` (e.g. `inspector` importing every UI plugin at api `configure`, or 14 running `autogen.py`) blocks boot; one hung `drain` blocks a reload; a client may set a call deadline of 600 s, so a drain can last 10 min. Only `reportFatal` has a bound (2000 ms). Daemon stop has no order, so `kv` could stop before its writers.
Options: A) One limit per hook in `Runner` (e.g. configure/start 60 s, drain/stop 5 s, then terminate and mark `failed`), plus a stop order: apis, drivers by in-degree, `kv`, `main` driver last. B) Per-module limits in each descriptor. **rec A**; `inspector` imports plugins lazily (in `start`).
decision? Y

Z1-11 | major | `configure()` vs `start()` vs `attach()`: what may be done when, and who may wait for a peer | 02 §5/§7, 05 §4/§10/§12, 09 §3.10, 10 §5, 11 §4/§6, 17 §3.1, 29 §3/§6, 28 §2 | L-001, L-002, L-006, L-018, C-msg-013, C-base-028, B-config-019, C-bus-028, C-base-047
Problem: 02 promises a consumer can read `kv` in its `configure()` without `not-ready`, but 09 never says when `attach()` runs and 11's example calls it in `start()`. Checks that need a peer ("`driverId` must be a Raw Relay Driver", 17's `hardware` from 14, a plugin binder) are "fatal at `configure()`", yet no peer has attached then; a `configure` that awaits a peer waits for a `start` that cannot begin (deadlock until the deadline).
Options: A) Rule: `attach()` is the last call of `configure()`; `configure` may call only `kv`; peer-dependent checks run at first link-up and degrade (link down + warning); 17's `hardware` becomes a subscribed reading that follows 14. B) Keep `attach()` in `start()` and drop the 02 §5 promise (consumers retry `not-ready`). **rec A**.
decision? Y

Z1-12 | major | Reload and restart semantics have holes | 02 §7.1/§8, 03 §2.4/§3.1, 05 §10–§12 | L-004, L-005, L-009, L-010, L-014, C-core-003, C-core-004, C-core-005, C-core-008, C-core-012, C-core-022, C-msg-014, C-msg-025
Problem: (1) A driver gets a listening socket "only if some other instance depends on it", but a reload that adds the first dependent leaves the driver untouched and the new link retries forever. (2) `restart` on a `failed` instance has no defined meaning (the runner offers no `respawn`). (3) Changing only `run` or `type` leaves `isConfigEqual` true, so the edit is accepted and does nothing. (4) Two reload triggers at once (`systemctl reload`, `apply`, `restart`) have no exclusion rule; "left out and not changed" has no baseline; hand-edit detection ("differs from what it last wrote") has no mechanism.
Options: A) Every driver always listens (a Unix socket is free); `restart` = stop if alive, spawn, configure, start; a head change (`run`/`type`) forces the "changed" bucket; one reload at a time, a second trigger is queued once; detect hand edits by SHA-256 of the file. B) Fix each locally. **rec A**.
decision? Y

## B2. Access and authentication

Z1-13 | major | `restartDaemon` and the package methods have no access mark; `restartDaemon` can also hang its own call | 03 §2.2/§2.4/§2.5/§3.1, 09 §3.2, 34-04-05 §8 | ACC-10, C-core-011, L-011
Problem: 03 §2.4 lists the marks of `apply`, `rollback`, `restart`, `reload`; `restartDaemon` (`mutates`) is not there, so it falls to the default `operate`. Any user who toggles lights could stop every driver, heating included. 34-04-05 already calls it `administer`. Also 03 §3.1 explains that `apply` must answer before the reload stops the api that holds the call; nothing says the same for `restartDaemon`, so drain waits for its own call.
Options: A) 03 §2.4: `restartDaemon` and every package method are `administer`; package writes with `proof`; `restartDaemon` answers, then stops. B) Add `proof` to `restartDaemon` too. **rec A** (decide the `proof` question: Y/N).
decision? Y

Z1-14 | major | Raw-bus, maintenance and "owned output" writes sit at the default `operate` | 09 §3.2/§3.11, 11 §4.1/§6, 12 §11.2, 16 §5, 18 §8/§11, 22 §3, 26 §1/§5.4, 27 §5.5/§7, 21-06 §3.2, 01 §7 | ACC-11, ACC-12, C-base-030, C-bus-060, C-bus-001, C-bus-002
Problem: no driver sets `access` on `MODBUS_RAW` writes, `sectionWatchdog.saveConfig/reset`, 1-Wire `store/remove`, DALI raw `send` and commissioning; with `drivers:['*','main']` every `operate` user can write any register. "Only writer of its relays" (26, 27) is not an access rule: an Inspector user can write the relay channel between the write and the driver's set-back, bypassing interlocks (both motor relays, fill + drain valves).
Options: A) Rule in 09 §3.2/08: raw and maintenance methods carry `call: 'manage'` or `'administer'` (one table in 08); outputs claimed by a safety driver refuse SET from any other origin (09 §3.11). B) Only mark the claimed outputs `write: 'manage'` at the binder. **rec A**.
decision? Y

Z1-15 | major | Reserved tails, wildcards and `returnFields:'*'` slip past the ACL | 05 §3, 09 §3.2/§3.7/§3.13/§7, 30 §5.3, 33 §5, 19 §2.4 | ACC-07, ACC-03, C-msg-009, C-msg-010, C-msg-041, b-msg-013, C-api-029
Problem: 30 §5.3 computes `allowed = privilege >= markOrDefault(element)`, but `$refs`, `$health`, `$subscriptions`, `$getCallProgress.<id>` have no element. A tenant with a flat-3 grant can call `home:$refs { type:'home.source' }` and list every device and room of other flats. A `view` caller using `returnFields:'*'` or a wildcard SUBSCRIBE receives sibling fields marked `manage`. `$getCallProgress.<id>` is readable by anyone who guesses the id.
Options: A) 30 §5.3: reserved tails need `view` on the driver address; `$refs` answers are filtered by `acl` like introspection; `$getCallProgress` only for the issuer; `$subscriptions` is `unknown-address` through the relay; the api checks marks per returned field and per wildcard match. B) Document as "visibility is address-level only". **rec A**.
decision? Y

Z1-16 | major | Zone scoping: the access boundary can be moved at lower privilege, and a zone user cannot read the hierarchy | 19 §8/§9, 30 §5.2/§5.3, 20 | ACC-09, ACC-13, C-home-012, C-home-014, C-api-013
Problem: zone methods are `administer` ("a zone is an access boundary"), but `updateRoom {zoneId}`, `updateGroup {roomId}`, `updateDevice {groupId}` are `manage`, so a flat manager can move the garage door's group into their zone. A `zone:flat3` grant does not reach `home:manage`, so the tenant cannot call `listHierarchy` and the Home UI has no room names. `acl` must parse the home driver's tail grammar (`device.local.12` from `device.local.12.unlock`) although tails are opaque (01 §6). Zone id has no charset.
Options: A) Assignment fields become `administer` (or separate `move*` methods); `listHierarchy` answered by `acl` from its own copy, filtered to the session's zones; `acl` gets the hierarchy member list instead of parsing tails; zone id `^[a-z0-9][a-z0-9-]{0,31}$`. B) Declare `manage` of a home driver = owner of all its zones. **rec A**.
decision? Y

Z1-17 | major | One proof strength for everything, and unclear whose privilege a PIN call uses | 09 §3.2, 30 §5.3/§8.1/§8.2, 03 §2.4/§2.5, 29 §5 | ACC-14, C-api-011, C-api-012, C-api-032
Problem: `access.proof` is a boolean. A 6-digit PIN at `l1` (shared with the 2N keypad) is enough proof for `main:installPackage` (code runs in the daemon) if that PIN's user holds `administer`. For a kiosk call it is unclear whether the session's grants, the PIN user's grants or both are checked, and whether `actor.level` is the session's level or the level proven for this call.
Options: A) `proof: true | 'uv'`: `uv` for config, package, rollback; any kind for door unlock; `actor.level` = highest level proven for this call; a `pin` call is checked against the PIN user only. B) Keep boolean, forbid PIN for `administer`. **rec A**.
decision? Y

Z1-18 | major | Rule consent is weaker than it looks and rules can act beyond their author | 20 §7/§9, 30 §8.3/§11.4, 29 §5 | ACC-15, ACC-16, C-home-008, C-home-035
Problem: consent is needed again only when `actions` or `options` change. Changing `triggers`, `limit` or re-enabling keeps the old consent ("unlock door when X" becomes "when any button"). `createRule` is `manage`, and actions run in the driver without ACL, so an author with `manage` but no `operate` on the door can make a rule that operates it. `by?: Actor` in 20 §9 is not declared `Values.actor()`, so a client could send `level:'l2'`.
Options: A) Consent again for every change except `name`, `ruleSetId`, `enabled:false`; `createRule`/`updateRule` check that `by` holds `operate` on each action target; `by: Values.actor()`. B) Leave as is and document the trust model. **rec A**.
decision? Y

Z1-19 | major | The browser is told to decide on grants it never receives | 34 §6, 34-02-03 §5 (`can`), 34-04-01 §5, 34-04-03 §3, 34-04-04 §3, 30 §6.1/§9.1, 33 §2 | ACC-08, C-ui-001
Problem: `can(address, op)` uses "access marks and the session's grants", and three apps gate on "`manage` on this node". No message carries grants: `auth_ok` has `principal, level, exp` and the token has no grants. (Downgraded from wave 1's blocker: a fallback exists, refusals answer `forbidden`.)
Options: A) `auth` extension adds `$ext.auth.me → { principal, level, grants }` for that session, subscribed so changes refresh it. B) `can()` knows only marks; the UI learns refusal from `forbidden` and disables on first failure. **rec A**.
decision? Y

Z1-20 | major | Is `auth` relayed when an api lists it in `drivers:` and also uses it as a private link? | 30 §3.1/§3.3/§15, 33 §5/§7, 05 §9, 02 §3 | C-api-002, ACC-06
Problem: `'*'` expands to every driver, `auth` included. 30 §3.1 says such an api relays what is not `inClients:'forbidden'` (the management methods); 33 §5 says a private link is never relayed. No rule for "both". Also `acl` without `auth` (and `auth` without `acl`) is undefined. (Downgraded from blocker: the two texts are not impossible together, the combination is just unstated.)
Options: A) One rule in 33 §5: "private link only" means not relayed unless also in `drivers:` explicitly or via `'*'`; relay then filters by `inClients`; `acl` requires `auth` before it (api `start` fails otherwise). B) `'*'` never includes `auth`. **rec A**.
decision? Y

Z1-21 | major | Browser session lifetime, renewal and close codes are not designed end to end | 30 §6.2/§7/§9.1, 33 §2/§11, 34 §3, 34-02-03 §4/§7, 34-04-05 §6.1 | C-api-005, C-api-006, C-api-007, C-api-025, b-msg-015, b-msg-016, b-msg-017, B-time-009, C-ui-025, C-ui-027
Problem: a browser holds only an HttpOnly cookie, yet the socket closes at `exp`+30 s unless a new token is sent in-band, and no `/auth/refresh` route exists. A one-time local session is "≤ 12 h, no refresh" but its token lives 10 min. The SPA maps only 4401: 4403 (revoked) reconnects forever, 4426 loops after an upgrade, 4410 should re-login. After `restartDaemon` nothing makes the SPA re-fetch `plugins.json`, so a plugin update runs the old module. "4408" has two 10 s timers; `time` is placed in `auth_required` in one place and `auth_ok` in another; `drain` vs `stop` close timing differs.
Options: A) Table in 34 §3: code → action (4401/4410 login, 4403 sign-out, 4426 reload SPA, 4429/1001/1011 reconnect, 4400 stop); a refresh route or "cookie session: `auth_ok.exp` = session end"; SPA reloads after any reconnect that sees a new `epoch`/build id; one 10 s budget from upgrade to server hello; `time` in `auth_ok`. B) Keep backoff only. **rec A** (passkey registration routes belong to M5, see section D).
decision? Y

## B3. Secrets, persistence

Z1-22 | major | Config draft stores plain `sensitive` values in the normal KV file, the RAM mirror and backups | 34-04-04 §6, 34 §5, 10 §7, 03 §4, 06 §4, 34-04-06 §7 | B-config-011, P-05, V-11, C-ui-005, C-ui-023
Problem: a typed password goes through `SET $ext.inspector.user.app.config.draft` into `api.<id>` in `kv.db`, readable by GET/SUBSCRIBE (access `view`), while 03 §4 promises a `sensitive` value is never read back. The Console "Recent" list is kept out of the server for the same reason, the opposite rule.
Options: A) Keep secrets of a draft in browser memory only (lost on reload, user retypes). B) User-data SET gets a `sensitive` option routed to `.secrets.db`, never served back. **rec A** (no new server path).
decision? Y

Z1-23 | major | KV `sensitive` is only half specified, and the word means two things | 10 §3/§4/§7/§8/§9, 19 §6, 29 §4, 30 §6.2, 03 §4, 06 §4 | P-06, V-10, C-base-001, C-base-002, C-base-003, C-base-009, C-base-012
Problem: §7 adds a `sensitive` flag but `kvClient.set(key, value)`, `KvOp` and the §3 args table have none. A batch mixing both kinds spans two sqlite files and cannot be one transaction. Not said if secrets are in the RAM mirror. "Sensitive" is a config annotation (never read back, 03/06) and a KV flag (read back by the owner, 10): 30 §6.2 uses both words in one table.
Options: A) `set(key, value, opts?: { sensitive })`; mixed batch refused (`bad-payload`); secrets are mirrored in RAM; rename the KV flag `secret`. B) Use `ATTACH` for one connection and keep the name. **rec A**.
decision? Y

Z1-24 | major | Backup, secrets and the node key: three stores, contradictory promises | 10 §7, 03 §4/§5.3, 30 §3/§3.1/§6.2/§11.1/§13, 29 §4, 33 §10 | P-01, P-02, P-03, P-04, C-core-028
Problem: 10 §7 says sensitive values are never in a backup by default; 03 §5.3 tars `/var/lib/kapsle` including `*.secrets.db` ("secrets in plain text"). The node key lives in `driver-auth`'s SQLite (30 diagram), in KV (§6.2, §11.1) or "in secrets" (§13), and 03 §4 secrets are keyed by a config `owner`, which a node key is not. 03 §5.3's prose list omits `auth.sqlite` (users, PIN hashes, keys); the "never two live boxes" warning omits the node key and sessions.
Options: A) One rule: node key in `auth.sqlite` (0600); backup = the documented tar, includes secrets, said plainly; 10 §7 reworded; `auth.sqlite` and TLS files outside `/var/lib/kapsle` named in 03 §5.3. B) Exclude `*.secrets.db` from backup and say Matter fabrics are lost on restore. **rec A** (a backup that cannot restore is worse).
decision? Y

Z1-25 | major | KV driver: no limits, no sqlite settings, no failure path, endpoint tails missing, and it is not "metadata only" | 10 §1/§3/§5/§6/§8/§9/§10, 02 §2, 22 §4.6, 24 §5.2, 26 §5.4, 27 §8, 19 §3/§5.1/§5.3, 34 §5 | P-08, P-09, P-12, P-18, P-19, C-base-004, C-base-005, C-base-006, C-base-007, C-base-011, V-20, C-hdrv-016
Problem: 10 says KV never holds readings and is fully resident, but 22 stores a 72 h sample ring and a ~50 KB forecast (~4.8 MB/day through whole-JSON writes), and 19/20/24/26/27 store counters, locks and state. No cap on key length, value size, keys per namespace or batch size; no journal mode or `synchronous` ("this ordering is the whole durability story" only holds with `synchronous=FULL`); a failed `reload` leaves gated requests hanging; the six endpoint tails are not shown; a changed `path` silently starts from an empty store.
Options: A) Reword 10 §1/§8: KV holds durable driver state too; caps (key ≤ 256 B, value ≤ 256 KiB, ≤ N keys, batch ≤ N ops) → `bad-payload`; `WAL` + `synchronous=NORMAL` or `FULL` stated; failed reload answers `not-ready` and reports health; list the tails; validate warns on `path` change; key-prefix table for 19/20. B) Keep metadata-only and move rings to their own file. **rec A**.
decision? Y

Z1-26 | major | Inspector user data: an api that "has no user data" keeps all of it | 29 §4, 33 §7, 34 §5, 34-02-03 §4/§10, 34-04-04 §9, 03 §6.3, 32 §2 | P-07, P-10, P-11, C-ui-004, C-ui-006, C-ui-007, C-ui-035, B-naming-003, C-api-034, B-naming-005
Problem: 29 §4 says an api has only identity state and "settings are config", but the Inspector keeps settings, drafts, shared apps and per-user data in `api.<apiId>`; renaming the api id (`ws` is created by bootstrap) loses it. `host.data.user` has no fallback without `auth`. The language is user data but must be sent in the first hello, before any user data can be read. All app instances are ONE key `shared.apps` (last write wins, 64 KiB total); the key regex `[a-z0-9._-]` rejects driver ids like `ONB`; `<realm>:<id>` in the key has no mapping from 30's `user:<id>`.
Options: A) 29 §4 allows extension user data under `ext.<id>.`; browser keeps a `localStorage` copy of `lang` for the hello and `host.data.user`; per-instance keys or a `rev` check for `shared.apps`; one rule `user:<id> ⇒ Actor{realm:'idp'}`, key grammar stated; a "clear data" action. B) Move Inspector data into a driver. **rec A**.
decision? Y

## B4. State, safety and wear after restart

Z1-27 | major | Fail-safe and "at daemon start" rules actually run on every instance restart; DALI re-push overwrites lights | 26 §7, 27 §8, 21-01 §3.1, 21-06 §1.1, 21-08 §1.1, 21-09 §3, 18 §10.1/§11, 19 §3, 02 §7.1 | L-015, L-016, P-13, C-bus-044, C-bus-045, C-bus-046, C-bus-047, C-bus-048, C-home-016, C-hdrv-036
Problem: most drivers define no `reload`, so a config change, an Inspector `restart` or a crash recovery stops and starts the instance. For 26 every zone goes to `baseline` (valves open) until the room devices re-send, up to 5 min; for 27 a running refill is cut; for home every light gets `startUp` applied and shutters get relays off. 18 §10.1 re-pushes `intensity`, `fadeTime`, `groups` to up to 64 gear at `configure()` from a KV record that holds only the binding (18 §11), contradicting 21-01 ("a DALI template does not apply `startUp`, the gear kept its state"). A timed `onFor` on a DALI light is lost and the light stays on.
Options: A) Rename the rule to "instance start" in 19, 21-xx, 26, 27; add `reload` for 26 `settings`; DALI re-push only configuration (fade times, groups, power-on levels), never `intensity`, and define `StoredDaliGear`; one read at `saveDevice`. B) Say plainly that a heating apply re-baselines. **rec A**.
decision? Y

Z1-28 | major | Safety protections fail open after a crash, a KV fault or a PLC loss | 27 §5.3/§8/§10, 26 §7/§9, 15 §5, 21-09 §3.1, 24, 12 §11.2 | P-17, C-hdrv-031, C-hdrv-037, C-hdrv-038, C-dev-040, C-base-084
Problem: 27 §10: "KV not reachable at start: defaults, mode `auto`, no lock" — the `refillLock` (mains valve forced closed after `mainsMaxS`) is cleared exactly when KV fails. Nothing closes the mains valve if the daemon dies while it is open. 26 relies on "15's section watchdog" to drop relays, which is a configurable device not enabled by default; nobody says who feeds it. 21-09: if the off-write after `pulseMs` of a door release fails, the relay stays on, no retry, no alarm. 27 float polarity ("true = up" vs `tank.low`) is undefined.
Options: A) Start with the lock set when KV is unreadable (cleared by `ack`); state per driver the fail-safe when the daemon dies (MWD enabled by default with a refresh owner, valve type NC, commissioning checklist); retry the off-write until acked; define float polarity. B) Accept and list as commissioning duties. **rec A**.
decision? Y

Z1-29 | major | Saved state is not saved when it matters; rolling wear budgets cannot be rebuilt after a restart | 19 §3, 21-05 §3, 21-06 §3.5, 21-07 §3.1, 24 §2/§5.2, 26 §3/§5.2/§7, 28 §5.4, C-hdrv-030 | P-14, P-15, P-16, C-dev-001, C-hdrv-004, C-hdrv-030, C-hdrv-043, C-home-041
Problem: `ctx.state.save` is debounced to once per 5 s; a cover that starts moving and loses power within 5 s still has `moving:false` and the old position saved, so after restart the position is believed and wrong. 24/26 keep "rolling 24 h" write counts as a bare `count` saved every 10 min; after a restart the window is unknowable and a restart loop can exceed the EEPROM or relay budget. Retry of a refused write has no interval (26 may write on every event until the 48/day budget is gone); 28 `TimeSwGlobalEnable` is rewritten every poll with no back-off.
Options: A) `save(value,{ now:true })` for every move start and confirmation (and say a flush on stop does not cover a crash); budgets saved as per-hour bucket counts or last-N timestamps, and after a crash without a record assume the day is used; a retry interval (`correction.everyMin`) and "3 tries then stop" for 28. B) Accept loss window, mark position unknown after any unclean restart. **rec A**.
decision? Y

Z1-30 | major | Handshake, "stays registered" and who wires `hw-modbus-kit` into 14 and 15 | 12 §2/§10/§13, 14 §3/§5/§6/§10, 15 §2/§3/§9/§11, 09 §3.10 | L-017, C-base-045, C-base-046, C-base-047, C-base-048, C-base-070, C-base-071, C-base-041, C-base-042, C-base-043, C-base-044, C-base-049, C-base-050
Problem: 14 §6 and 15 §9 say a unit whose handshake fails keeps its devices registered and answers `unreachable`; but devices are bound by `bindDefinition()`, which runs only after the handshake (15 §3), so before it only `<unit>.typeInfo` exists and a GET answers `unknown-address`. `createHwModbusKit(kit: DriverKit)` needs a kit that 14/15 are told never to touch; who calls `attach()` is unnamed; the retry loop is "once" in 12 and "forever" in 14/15; resolve failures are found at bind time, not in `configure()`. Scan loop reads inputs with FC3 and has no overrun policy; `GET` before the first scan and the stale channel are undefined; the worked PWM example has two shapes.
Options: A) Bind all devices first and gate handlers (`unreachable` until handshake), scan only after; `createHwModbusKit(ctx, tx)` builds the kit and exposes `attach()`; add `kit.prepare(defs)` in `configure()`; retry loop (5 s → 60 s) lives in the kit; fix FC selection, `'skip'`, and the PWM example. B) Only `typeInfo` before the handshake; fix 14/15 text and tests. **rec A**.
decision? Y

## B5. Config model and messaging contracts

Z1-31 | major | Config shapes that cannot be written as `ValueType`, and checks done at the wrong stage | 02 §6/§7/§9, 06 §3/§4, 11 §4, 13, 14 §2, 15 §2, 16 §2, 18 §2, 22 §2, 24 §2, 26 §2, 27 §2, 28 §2, 19 §8, 21-06/10/12 | L-007, B-config-005, B-config-006, B-config-007, B-config-008, B-config-009, B-config-010, B-config-016, B-config-022, C-core-009, C-core-010, C-hdrv-005, C-hdrv-006, C-base-080, C-base-081, C-dev-002, C-home-005
Problem: (1) 14/15/16 check duplicates and ranges as `rules` at parse time (Inspector `validate` answers `invalid`, nothing touched); 22/24–28 check the same things "fatal at `configure()`" after `apply` has already stopped the old instance. (2) `ModbusTransportConfig` exists only as a TS union; 14/16 re-declare it with different `min`; 15's `ExtensionConfig` is a TS interface; 22/27 use untagged unions (`Address | Linear`) that 06 cannot express. (3) `drivers` is stripped from every head although only apis use it. (4) cross-field rules ("`tiltMs` < `upMs`", "co2 or voc") have no hook. (5) 15 §2 says `baud`, everything else `baudRate`; `unit` vs `unitId`; 24 uses flat `host/port` for a listener where 29 uses `listen`. (6) No driver states its `declaredLinks`; 02 §9 promises a port/serial collision warning but `main` sees no keys.
Options: A) One rule: config-only checks go to `rules`/`min`/`max`; `configure()` rejects only for things that need the world; export `ModbusTransportValues`/`LineTransportValues`; tagged unions only; one name per key (`baudRate`, `unit` 1–247, `listen`); optional `validate(settings)` hook on templates and `Configurable.claims(config)`; `Values.address()` contributes its driver id to the links. B) Fix per doc without a rule. **rec A**.
decision? Y

Z1-32 | major | `$health` has no defined shape although the UI and drivers depend on it | 05 §3, 08 §2, 09, 11 §3, 13 §2, 16 §8, 18 §7.2, 34 §3/§4, 34-03-01 §3, 34-04-01 §4, 34-04-02 §3.2 | b-msg-012, V-08, C-ui-013, C-msg-018, C-bus-017, C-bus-055
Problem: 05 §3 leaves the value "the driver's own business". The Inspector reads "degraded" and a "health detail" from every driver; 18 aggregates five states, 11 has the same five, 13's `LineHealth` has others, 16 says "reports `degraded`", kv/system/almanac/home say nothing. A GET before the first emit is undefined.
Options: A) One type in 08/09: `Health = { state: 'online'|'degraded'|'offline'|'unknown', detail?: LocalizedText }`; driver-kit emits it and answers GET; each driver maps its own states. B) Leave per driver and make the UI show "unknown". **rec A**.
decision? Y

Z1-33 | major | `bytes` values and large frames: no encoding, no limits on the internal link or upload path | 06 §2, 05 §2/§11, 01 §3, 33 §3/§9/§10/§11, 03 §2.5, 17 §7 | b-msg-018, C-msg-005, C-msg-030, C-msg-016, C-api-020, C-api-026, C-core-030, C-ui-037, C-bus-027
Problem: `Value` is JSON-like and links are "length-prefixed JSON", but `bytes` is `Uint8Array` and `installPackage` takes a 4.8 MB (up to 50 MiB) tarball; no base64 rule. No prefix width, `maxFrameBytes`, in-flight cap, malformed-frame rule. Worst-case upload memory is 2 refs × 50 MiB × 64 sessions on a small PLC; the temp dir may be tmpfs; a slow POST has no read timeout. `LogLine.text` and the Console line have no size cap; NaN/Infinity cannot be JSON.
Options: A) 05 §2: `bytes` travels as `{ "$bytes": "<base64>" }` (or `$upload` bytes never use the link: `main` reads the file by ref); 4-byte big-endian length, `maxFrameBytes` 1 MiB, link closed on a malformed frame; global upload cap and read timeout; `upload.maxBytes` added to server `limits`. B) Leave to coders. **rec A**.
decision? Y

Z1-34 | major | Subscriptions: `seq` scope, no initial value, and state changes that never reach the client | 05 §2/§4/§7.1, 33 §4/§6, 29 §7, 30 §5.3, 21 §1.4 | b-msg-009, b-msg-010, b-msg-011, b-msg-014, C-msg-006, C-msg-007, C-msg-008, C-msg-009, C-msg-011, C-api-015, C-api-016, C-api-017, C-api-019, H-016, C-home-018
Problem: `seq` is "per driver" in 05 §2, "per address" in §7.1, and restarts after a driver returns; 33 says "higher is newer", so a client that drops lower values loses everything after a restart. `subscribe` delivers no first value and the consumer is not told to GET. `subscribe` is one handler per address, so an api relaying 3 clients would overwrite handlers. A device going `unreachable`, an ACL change ending a subscription, or `$links` down replaced by a later `up` (coalescing) are not reported to the client. 21 uses the word `seq` for button events with another meaning.
Options: A) `seq` = per (provider, address, subscription), restarts on every replay; client forgets its `seq` on `$links` up; `subscribe` delivers the current value first; api keeps its own client table; `$links` events never coalesced across a down; add an event `error`/`subscription-ended`; rename 21's counter `n`. B) Keep minimal and let clients re-GET. **rec A**.
decision? Y

Z1-35 | major | Value type system: "no value yet", `scaler`, array limits, limits that nobody enforces | 06 §2/§4/§5, 08 §2, 09 §3.2/§3.13, 19 §2.4, 20 §9, 21 §1.2/§1.4, 21-04, 21-08, 21-10, 21-12 | C-msg-031, C-msg-032, C-msg-033, C-msg-034, C-msg-035, C-msg-036, V-09, H-015, H-013, C-dev-003
Problem: 06 §4 allows `optional`/`default` only on struct members, yet 21 uses top-level `reading(Values.optional(X))` (Thermostat `temperature`, `fault`, …). 08 §2 says "no value yet" must be representable, but no schema admits `null` and no doc says what GET returns before the first read. `scaler`: does `decode` scale, and are `min/max` raw or scaled? `min`/`max` on an array mean nothing (no `minLength`). Limits are advisory; for virtual devices (home setpoint, rule options) nobody enforces them.
Options: A) Define `Values.nullable`/"no value yet = `unknown-value` answer"; `decode` never scales, `min/max` in wire units, example `uint16 scaler 0.1`; add `minLength`; `limits:'binding'` stated for 19/20 methods. B) Keep it per driver. **rec A**.
decision? Y

Z1-36 | major | 09 interfaces disagree with its own prose, and GET/SET failure semantics are open | 09 §3.1/§3.2/§3.3/§3.4/§3.6/§3.13/§4, 22 §3, 21-13 §2, 12 §3/§5, 14 §6, 24 §5.1, 05 §8 | ACC-02, b-msg-002, b-msg-003, V-05, V-06, C-msg-040, C-msg-042, C-msg-043, C-msg-044, C-msg-045, C-msg-046, C-dev-005, C-hdrv-010, C-base-043, C-base-044
Problem: the type blocks have `access.relay?: false` while the prose, 29, 30, 33 use `inClients`; `BoundEndpoint`, `BindHandlers`, `DriverKit` exports and `RefType` owner are elided. 22 and 21-13 write `method('reads', args, result)`, which is not an effect and swaps the argument order. The `'@'` field of `DI` is flat in 09 and `polled:{…}` in 12. How a GET answers `unreachable` is unstated; "SET done" (accepted, queued or applied?) is unstated; a duplicate tail is a throw or a report; `checkRefs` is sync but `list` is async; a `kinds` change can omit a re-bound kind.
Options: A) Edit 09: `inClients?: 'forbidden'` everywhere; list exports and the mapped types once; `SourceUnreachable` legal from `onGet` and `onSet`; "SET resolves when the driver has accepted the write; a following GET shows it"; `checkRefs` async with `limit`; fix the four `method(...)` examples; use `polled` in the DI example. B) Per-driver clarification. **rec A**.
decision? Y

## B6. Home

Z1-37 | major | "Stale" means four different things and the home rule is contradicted | 21 §1.2, 19 §2.2/§5.2, 22 §1/§3/§4.5/§6, 21-13 §2/§3, 21-04 §1.1, 24 §4, 25 §4, 12 §9, 18 §10, 34-02-02 §8/§9.4, 34-03-01 §5.4, 08 §2 | H-002, V-07, V-18, C-hdrv-002, C-ui-009, C-dev-081, C-dev-006
Problem: 21 §1.2 says a source's staleness is never a field and folds into `reachable`. 22 has `stale` as a field (age-based) and a replica shows "master down as `source`/`stale`, never `unreachable`"; 21-13 repeats it but none of its types has `stale`, so old warnings and forecast-fed temperature look live. 12/18 use `stale` = "last attempt failed", 25 uses "not refreshed in 3 periods". 24/25 cite 09 §6 for staleness, which is about introspection. The generic Inspector view "knows no kind" yet must find `polled.stale` by name.
Options: A) Home types carry `stale`/`at` for almanac types (stated as an exception in 21 §1.2), or the templates call `markStale(true)`; glossary in 08 §2: driver `stale` = last attempt failed, age-based = `at`; the generic view looks for exactly `polled.stale`. B) Remove `stale` from 22 and use `reachable` only. **rec A**.
decision? Y

Z1-38 | major | Home device sources: partial loss, shared writable sources, import loops, exposure | 19 §2.1/§2.4/§3/§5.2/§7/§8, 21-10 §3, 21-04 §3.6/§3.9, 21-07 §3.1/§3.2, 22 §6, 21-13 §3.6 | H-006, H-008, H-020, C-dev-021, C-dev-051, C-home-001, C-home-007, C-home-015, C-home-006, C-home-010, C-home-005
Problem: 19 says `reachable` needs every source of a role; 21-10 and 21-04 say "one lost sensor is left out" (never happens under 19's rule). Two devices may share one writable relay or DALI gear, breaking echo detection. `exposed` defaults true and import is automatic, so A↔B remotes import each other's imports in rounds with no guard; the almanac master's devices must be `exposed:false` but a bundle cannot set it. A window/cover bundle without `feedback` refuses every cover-down. `updateDevice` cannot ungroup a device (`groupId` has no `null`).
Options: A) 19 §3: role flag `partial:true` (needs ≥ `min` sources); a writable source belongs to one device only (`in-use`); import skips devices whose `origin` is `remote`; bundle can declare default `exposed`; `feedback` required for both members; `groupId: string|null`; error kinds for the remote cases. B) Document as admin duties. **rec A**.
decision? Y

Z1-39 | major | Rule engine edge cases: baselines, queues, coalescing and the minute tick | 20 §2.1/§3/§5.1–§5.6, 21-03 §1.1/§3, 21-05 §3, 21-13 §1.2, 19 §3, 05 §7.1 | C-home-004, C-home-009, C-home-023, C-home-026, C-home-039, C-dev-080, H-010, C-home-021
Problem: "the first value is the baseline" is not defined for re-bound devices, remote reconnect or a late source (a real press can be swallowed). A rule with equality on `06:30` misses its minute if the `Clock.now` tick is coalesced. A double press makes six events and two quick double presses exceed the default `{10 runs / 1000 ms}`. The queue of 16 is per rule or per set? A persistent timer resumes "once the rule engine has taken its baselines" but `AssemblyContext` has no ready signal. Omitted `fields` includes countdown fields that tick once a second. No caps on devices, rules, names.
Options: A) Baseline retaken only at rule start and on re-bind/reconnect; time rules fire when `now ≥ time` and not yet fired today; button default limit raised or `fields` required for `switch`; queue 16 belongs to the set; `ctx.whenRulesReady()`; countdown fields excluded from default `fields`; caps (≤ 500 devices, ≤ 200 rules, names ≤ 64). B) Leave to rule authors. **rec A**.
decision? Y

## B7. System driver

Z1-40 | major | System driver: `journal` log source cannot exist without exec; `info`, `storage`, `cpu` and log scans are unbounded | 17 §3/§3.1/§4/§5/§6/§7/§7.1/§8/§10, 14, 03 §2.3, 34-04-01 §2–§5, 34-04-03 §5 | C-bus-020, C-bus-021, C-bus-022, C-bus-023, C-bus-024, C-bus-025, C-bus-028, C-bus-029, C-bus-030, C-bus-032, C-bus-034, B-config-018, B-config-019, C-ui-017, C-ui-016
Problem: `kind: journal` needs `journalctl` or a native binding; §8 forbids a spawned child and §10 tests that none is spawned. No config schema, scan interval or emit rule for `load`/`network`; `storage` lists every mount in `/proc/mounts` (tens of entries); `cpuPct` cannot come from one read of `/proc/<pid>/stat`; a rare-level query over a big journal has no scan budget; `info` is computed once at `configure()` so `hardware` stays absent if 14 is late. The Logs app needs `main.logging.level`, which no endpoint carries; `info/network/processes` have no access mark.
Options: A) Allow one exec exception for `journalctl` with `--output=json` and a deadline (or drop `kind: journal` for v1 and read the log file only); add `SystemConfig`; `scan.intervalMs` 10 s, emit on change threshold; fs-type allowlist; `cpuPct` = delta since the previous call; scan budget with `older` cursor; `hardware` as a subscribed reading; `level` in the `main:config` reading; marks `manage` for `info`, `network`, `processes`. B) Drop journal and processes from v1. **rec A** (wave 1 called it blocker; downgraded after checking: the file source works, only the journal kind lacks a mechanism).
decision? Y

---

# C. Further majors, short form (not in the top 40)

These are real and in scope, but local to one doc or one driver. Same meaning of severity (all major). `Dec` = decision for Tomas needed (Y) or a coder-level clarification (N). The suggested fix is one line.

| Id(s) | Docs § | Problem in one line | Suggested fix | Dec |
|---|---|---|---|---|
| B-naming-004 | 19 §3/§7/§9, 30 §2/§11, 09 §3.12 | The other PLC has three names (`RemoteRecord.id`, `url`, `node:<nodeId>`); `nodeId` is also a Matter id and a hierarchy id | `RemoteRecord.id` = the peer's `nodeId`; Matter's becomes `matterNodeId` | Y |
| B-naming-006, B-naming-007, C-ui-018 | 07 §3.5, 17 §7, 03 §2.2, 05 §2, 34-04-03 | A driver and an api may share an id, but a log line has only `instanceId`; `instanceType` (05) and `kind` (03) swap meanings | Log line gets `instanceKind`; `LogQuery` and the `driver=` URL param take it | Y |
| B-naming-013, C-api-021 | 33 §8/§9, 30 §4.3/§12, 29 §6 | Old product name in wire names: `_evok._tcp`, `X-Evok-Upload`, `evok/<driver>/<tail>`, `evok.*` attributes | Rename to `kapsle`; make the MQTT topic root configurable | Y |
| B-naming-010, ACC-17 | 19 §9, 26 §2, 30 §5.2, 09 §3.8 | `zone`, `group`, `level`, `manage` each mean 3–4 things; heating zone `flat1.living` looks like a grant zone | Heating `zone` → `loop`, relay `group` → `bank`, auth `level` → `assurance` | Y |
| B-naming-002 | 26 §2/§4, 09 §3.4/§7 | Zone ids contain dots, so `zone.*` matches the wrong thing and `flat1`+`living` can clash with `flat1.living` | Id pattern without a dot in 26 | Y |
| H-004, C-dev-050, C-hdrv-029 | 26 §4/§5.1, 21-10 §2/§3.3 | 26 sends `reason:'circuitOff'`; the home `Reason` enum has no such value | Add `circuitOff` to `Reason` (or map to `fault`); say `heat` → `ok` | Y |
| H-001, C-home-002 | 21 §1.8, 19 §2.1/§3/§10, 21-02, 21-03 | `identify` rule told four ways (lights only / `indicator` role / both) | One rule in 19 §2.1: bound by lights and by templates whose `indicator` has a source | N |
| H-007, C-dev-006 | 21 §1.7, 21-07/08/10/12 | `fault` has four shapes; `WaterValve.fault` is always present | Say "per type" and list, or align to `optional(struct)` | Y |
| H-005, C-hdrv-024, C-hdrv-007 | 21 §1.7, 25 §3.2, 28 §4/§5.5 | `localChange` / `externalChange { at, fields }` and two echo filters (10 s vs two polls) | One name and one echo rule | Y |
| H-017 | 19 §8, 20 §9, 21-07..28 | `domainErrorKind` kebab-case in management, camelCase in drivers | One spelling rule in 21 §1.7 or 09 §3.6 | Y |
| H-018 | 21-06/09/10/12, 22, 28 | Names with two meanings: `source` (4), `boostMin`, `filter` shape, `clearFilter`/`resetFilter` | Rename `wind.source` → `wind.link`; one filter shape and call name | Y |
| H-012 | 19 §2.1/§2.2 | "every reading is `subscribe:true`" but `info` is not | `info` subscribe true | N |
| B-config-002 | 02 §3/§7, 03 §6.1, 34 §1 J1 | What a fresh install's static file holds is not stated (`dynamicConfig:false`, bootstrap `off` ⇒ J1 cannot start) | Ship `main:{ dynamicConfig:true, bootstrap:{ enabled:auto } }`; missing static file = that default (content here, packaging = M3.15) | Y |
| B-config-003, B-config-004, C-core-013, C-core-014, C-core-024, C-api-022 | 03 §6.3/§7, 33 §10 | `/setup`: `urlOf` reads `listen` that may be absent; collision with an existing `ws` id; no body/time limits, no single-flight; `isWildcard` undefined | `wsUrlOf(entry)` helper with port 8401; 422 `id-collision`; body ≤ 8 kB, one POST at a time | N |
| B-config-012 | 03 §5.1, 19 §2.4/§5 | Config stores no filled-in defaults; home settings store them (a changed template default never reaches existing devices) | Decide once; recommend "stored as set, defaults at read" | Y |
| B-config-013, C-ui-021, C-ui-022, C-ui-023 | 34-04-04 §6/§7, 03 §2.4 | `Draft` vs `Changeset` conversion, `ReloadPlan` wording, rebase mark, `rejected` phase not written | One line: `toChangeset(draft)` splits `InstanceKey` at the first `.`; list plan values | N |
| C-core-006, C-core-007 | 02 §6/§7 step 4, 03 §2.2, 01 §3/§4/§8 | Where plugin `import()` runs at cold start (in `main`'s own process vs the main-driver worker); "three placements" vs two | State: resolution at startup in a helper; two placements | Y |
| C-base-022, C-base-023, C-base-024, C-base-025, C-base-026, C-base-027, C-base-029, B-config-007 | 11 §2/§3/§4/§4.1/§6, 13 §2/§5 | Modbus kit: no default timeouts, retries, breaker or probe numbers; no wire limits on `count`; RX-flush subclass has no extension point; two reconnect supervisors; TCP mutex unstated; `RemoteLink` needs a `DriverKit` | A numbers table; `max` on codecs; line-kit owns reconnect; `remoteLink` factory dep | N |
| C-base-060, C-base-061, C-base-062, C-base-063 | 13 §2/§5 | `write()`/`open()` failure is a throw (basics/02 says value); liveness cannot be known from bytes; no backoff numbers; `close()` while reconnecting has no abort | Result type; `reportFailure()`; numbers | N |
| C-base-082, C-base-083 | 15 §5 | Bus-budget formula, thresholds and shared-line sum are missing | Give formula and 25 %/50 % thresholds | N |
| C-bus-001, C-bus-003, C-bus-004, C-bus-007, C-bus-008, C-bus-010, C-bus-005, C-bus-006 | 16 §4–§8, 09 §3.13 | 1-Wire: candidate list and `discover` result shape, error kinds, tail form depends on enabled count, `unreachable` threshold, throttle formula, `polled` source, ROM id format | Tables for each; tail form fixed by definition | N |
| C-bus-049, C-bus-050, C-bus-052, C-bus-056, C-bus-057, C-bus-059 | 18 §5.1/§7/§9/§10/§11 | DALI: traffic-tap decode table, `setShortAddress` order, `status` poll interval, level ranges 1–254, DAPC sequence for older gear | Decode table; fix ranges; add interval key | N |
| C-bus-058 | 18 §6, 13 §2 | DTR-powered DALI232 needs a serial control line; `LineTransport` has none | `setSignals({dtr})` or a serial config field | N |
| C-hdrv-022, C-hdrv-023 | 25 §2/§3/§5.1/§6.1 | MIM: "table never changes" vs extras bound later (unbind/bind); `Features` type never defined | Define `Features`; say extras are bound once at `attach()` with a flag | N |
| C-hdrv-039 | 27 §6.1, 12 §11.1 | `unipi.ai` current unit (µA?) and member to read not named | State unit and member | N |
| C-dev-010, C-dev-014, C-dev-020, C-dev-030, C-dev-052, C-dev-054, C-dev-055, C-dev-056, C-dev-070 | 21-06 §3.2/§3.4, 21-07 §3.2, 21-08 §3.2, 21-10 §1/§3, 21-12 §3.1 | Device-template details: run time when position unknown, gust age vs `wind.at`, window `open` race, valve duty-cycle vs `state`, PI formula and period, outdoor averages after restart, `auto` mode, override end, relay-fan `percent` | Formulas and one rule each | N |
| C-home-003, C-home-011, C-home-016 | 19 §6/§8, 21-01 §1.3/§3.1 | Failed SET leaves the target visible?; `commission` has no deadline or cancel; `onFor` on a DALI light lost on restart | Re-emit previous value on failure; 120 s deadline; per-template note | N |
| C-api-018 | 32 §5, 33 §7, 30 §5.3 | `acl.afterIntrospect` may filter the shared cached introspection in place | Cached payload is frozen; hooks return a copy | N |
| C-ui-003, C-ui-008, C-ui-028 | 34-04-06 §4.1, 34-03-01 §5.1/§5.4, 34-02-03 §3, 34-04-04 §4.2 | Console confirm on a listed channel SET; "only rows in view are subscribed" vs section badges and Problems filter; plugin `for` is three namespaces in one field | Confirm rule; subscribe by section summary; add `forKind` | N |
| B-time-010, B-time-011, C-msg-003, b-msg-020 | 05 §4, 07 §6, 09 §3.12, 11 §4, 33 §11 | No default call budget at the messaging layer (three coincidental 5000s); `RemoteLink` re-bases `timeoutMs` | `defaultCallBudgetMs = 5000` in 07 §6; sender sends `remaining` rounded up, min 1 | N |

---

# D. Belongs to M3.15+ or M5 (not ranked)

| Id(s) | Docs § | Item | Goes to |
|---|---|---|---|
| C-core-015, C-core-016, C-core-018, C-core-020, C-core-019, B-config-017, B-config-015, B-config-020, C-core-025, C-core-027, C-core-017 (the plugin-resolve part), L-021, C-ui-029 | 04 §6.1/§7/§9.2–§9.5, 02 §7.1, 03 §2.5 | Plugin roots (`config check` uses `next`), duplicate package in two roots, `locked` without `packages`, `plugins sync` hash compare, unquoted versions in `packages`, drift on reload, npm deadline, `plugins.json` timing | M3.15 plugin bootstrapping |
| P-04, C-api-030 | 29 §4, 33 §10, 03 §5.3 | Where an api's TLS key/certificate lives (KV vs files); only the file case is in M3.14 (admin owns the files; include them in backup if outside `/var/lib/kapsle`) | M3.15 TLS |
| B-naming-009 | 01, 04 §4, 11, 12 | One package, several names, three kind namespaces; reserved-namespace list | M3.15 (package list); the namespace rule stays in 04 §4 |
| C-bus-009 | 16 §6 | Owserver client: no interface or library named | M3.15 (dependencies) |
| C-bus-042 | 18 §6 | Foxtron ASCII layout needs the vendor document; none in the repo | M3.15 hardware facts |
| C-api-008, C-api-033 | 30 §7.1/§8.2 | Signature algorithm (ES256?), canonical `argsHash`, DPoP checks, passkey assertion format — interoperability with the shell app | M5 (31) and IdP facts (M3.15) |
| C-api-009, C-api-010 | 30 §4.2/§8.2 | PIN lookup cost (Argon2 per user) and failure counters shared "across the site" | M5 (PIN uniqueness, 30 §16) |
| C-api-007 (the passkey registration routes) | 30 §7/§10 | Routes for browser passkeys, K/B removal | M5 (31 shell app) |
| C-api-038 | 30 §11.3 | Node key rotation as one attribute | M3.15 (IdP/hardware facts) |
| C-ui-033, C-ui-034 | 34-04-05 §2, 34-02-03 §7 | Package named `install` collides with a route; immutable cache of a reinstalled version | M3.15 (plugin install path) |
| C-home-033 | 19 §6/§8 | `pairingCode` not marked `sensitive` | M5 (37 Matter bridge) |
| C-bus-072..C-bus-078 (ISM8 library details) | libs/01 §5–§7 | Library-internal questions: DP53 debounce rule, `readAll` trigger, `allow` default, `fetchInfo` timeout | library repo (`wolf-ism8`) placement task |

Note: Z1-09 (ISM8 constants) stays in M3.14 because the doc is in scope.

---

# E. Compact table — clearly minor items

Ids that already appear in an issue above or in section C are not repeated. Sev = minor unless noted. Wave-1 coder ids are grouped by doc to keep the table short.

| Id | Doc § | One line |
|---|---|---|
| ACC-04, V-14 | 06 §3 vs 29 §5 | `Values.actor()` comment lists 3 members, `Actor` has 5; write "defined in 29 §5" |
| ACC-06 | 30 §3.3, 33 §7 | `acl` without `auth` (and the reverse) undefined (covered by Z1-20 option) |
| ACC-16 | 30 §11.4, 20 §7 | Delegation text does not cover a rule calling a remote lock |
| ACC-03 | 30 §15 vs 33 §5 | Forbidden field answers `forbidden` (30) vs `unknown-address` (33) — use 33 |
| b-msg-004, b-msg-006, b-msg-007 | 29 §8, 33 §3 | `not-subscribed` missing in the 29 §8 table; `WireError` has two `internal-error` arms; wire differences from 05 §2 list incomplete |
| b-msg-008 | 33 §6.1 vs 05 §6 | "`since` in options" for `$introspect` subscribe contradicts 05 (GET only) |
| b-msg-021, b-msg-022 | 33 §2, 30 §8.2, 01 §5/§6 | `client`/`session`/`origin` words reused; 01 describes an envelope 05 does not have |
| B-naming-001, B-naming-003, B-naming-008, B-naming-011, B-naming-012 | 09 §7, 33 §7, 34 §5, 04 §4, 19 | Two `*` grammars; `$ext…user.<key>` grammar; `custom/` ids have no namespace; `origin` four meanings; `templateKind` is an id |
| B-config-014, B-config-021, B-config-023, B-config-024 | 34-04-04 §4.2, 04 §2, 22 §6 | `kv` missing from reserved ids; "kind" overloaded; `local`/`ref`/`settings` overloaded; `masterConfig` is a cache |
| B-time-009, B-time-012, B-time-013 | 30 §9.1/§13, 14/15 `rates`, 16 §2 | `time` placement; `rates` bare numbers; `intervalMs` min 1 |
| P-12, P-15, P-18, P-19 | 10 §10, 19 §3, 20 §5.5, 10 §2 | `path` change copies nothing; rule-state write policy; KV key-prefix table for 19/20; second kv instance has no use |
| V-15, V-16, V-18, V-19, V-20 | 21 §1.5, 24 §3, 21 §1.2, libs/01 §3, 34 §5 | Countdown unit names; `label` not `Values.text()`; `wind.source` exception; DPT 9 `7FFF` → absent; who enforces 64 KiB |
| H-009, H-010, H-011, H-013, H-014, H-015, H-016, H-019, H-020, H-021 | 20 §2.1/§3, 21 §1.1/§1.2/§1.4, 21-07, 22, 26 §3 | `position.current` vs `lift`; countdown fields in default triggers; "same field" differences in 21-13; percent type rule; unit suffix list; unknown vs absent; `seq` resets at start; bundle member lookup patterns; `feedback` needed for `confirm`; hint text |
| L-008, L-010, L-019, L-020, L-021, L-022, L-023 | 02 §7, 05 §12, 24 §8, 29 §3, 03 §6.1, 28 §7, 11/25 | "fatal" two meanings; pseudo-code vs 02 signatures; listener retry 24 vs 29; bootstrap links; plugin "loaded" status; stale "three placements"/"in-process"; "Raw Relay Driver" two uses |
| C-core-019..C-core-032 (minor) | 02, 03, 04 | Unquoted versions; sync hash compare; missing dynamic file at first apply; `restart` of `kv`/bootstrap; `apply` answered before a rejected reload; `isWildcard`; `guard` throws vs value; enable/disable timing; file modes of dynamic/secrets files; "supervises" wording; `Buffer` vs `Uint8Array`; id length (socket path) |
| C-msg-014..C-msg-052 (minor) | 05, 06, 07, 08, 09 | Clean worker exit ignored; `MessageId`/tail grammar; unknown `v` or method; progress race; `$health` answered by driver-kit?; backoff numbers; hrtime wording; log queue size; `correlationId` field; crash restart by operator; `default` on non-struct member; `Values.json` is `unknown`; change-log chatter; `removeGroup` children; `kapsleVersion` range; `resolveDeviceKind` memo; field-key grammar; "never blocks" not testable |
| C-base-008..C-base-012, C-base-031, C-base-051..C-base-057, C-base-062..C-base-064, C-base-072..C-base-075, C-base-085..C-base-088 | 10, 11, 12, 13, 14, 15 | Secrets file name for non-`.db` paths; `origin.instanceType` values; `undefined` value; test for `sensitive`; `info.code` type location; unbranded `Millis`; "fresh" cache; MWD factory timeout; `ResolvedFeature` shape; `new Date(0)` as unknown; `unitLabel` language; per-driver rate names; `kind` mapping 11 vs 13; autogen `schema` mismatch; `rates` cap; 14 `ValueType` vs 15 interface; group label wording; one parity per line; binder resolve timing; EMO-R8 refs; untestable warn threshold |
| C-bus-011..C-bus-018, C-bus-026, C-bus-027, C-bus-029..C-bus-034, C-bus-052, C-bus-055..C-bus-057, C-bus-059..C-bus-062 | 16, 17, 18 | 1-Wire interval default, `store` args, fingerprint, two defs per family, dependency on kv, KV layout, `reload`; system: `limit` bounds, text cap, `usedKb`, `network` source, five "devices" with two methods, log cursor after copytruncate; DALI: `$health` order, ranges, status poll, group cache from unsaved gear, fade-to-off cache |
| C-dev-004, C-dev-007, C-dev-011..C-dev-017, C-dev-022..C-dev-024, C-dev-031..C-dev-034, C-dev-041..C-dev-043, C-dev-053, C-dev-057..C-dev-060, C-dev-065, C-dev-066, C-dev-071, C-dev-073..C-dev-075, C-dev-081..C-dev-083 | 21-06 … 21-13 | `Values.void` as a reading type; timestamp seconds; `stop` target; `goTo` args; `reversePauseMs`; level-2 refusals; `liftMs`; relay echo; `AccessClosure` proof; `queue` limit; pause/resume timing; relay state while daemon down; lock open-door rule; `lastOperation` without value; PI anti-windup; `boost` set; limits default; roles not `DeviceType` ids; litres from capacity; `startUp`; `boost` not saved; modes refused at save; step/period; `reachable` rules in 21-13; `DayOutlook` required fields; `Clock.now` fields |
| C-hdrv-008..C-hdrv-021, C-hdrv-025..C-hdrv-028, C-hdrv-032..C-hdrv-036, C-hdrv-040..C-hdrv-042, C-hdrv-044..C-hdrv-048 | 22, 24, 25, 26, 27, 28 | `Clock` shadows 07's; errorKinds on `readAll`; `DateStr` pattern; series horizon; ring vs 15-min slots; replica `parts`; ≈ 4.8 MB/day KV write; `timeProgram` flags; label table; jump filter fields; `writes24h` format; `altMode` mapping; `modeConflict` source; write queue depth; `MimCallError` mapping; correction ranges vs 24; `relay.<zone>.<n>`; own-write detection; R6 hysteresis; baseline relays at start; pump before level known; `supply.demand` reset; `optional` as a key; register map count; standby SET; "in-process"; clamped echo; clock write source |
| C-home-013, C-home-017..C-home-021, C-home-024, C-home-025, C-home-027..C-home-032, C-home-034, C-home-036..C-home-038, C-home-040..C-home-042 | 19, 20, 21-01..21-05 | Who generates ids; `onLevel` default; `restart({ms})`; "any light on"; promise cancel after 100 ms; counter vs record write order; first `reachable` emit; held button at start; setting ranges; `warnBeforeMs`; emit order at expiry; echo equality after rounding; `find` prefix; `hierarchyRev` start; rule method marks; `kapsleVersion` format; `product()` deadline; when settings are written to the source; `save` scope; `removeBundle` missing member |
| C-api-022..C-api-039 (minor) | 29, 30, 32, 33 | `urlOf` vs `publicUrl`; `auth` hook list; 30 d idle/absolute; `auth_invalid` vs 4401/4410; `limits` untyped; UNSUBSCRIBE rule; `$links` seq; `access.proof` boolean vs `kinds`; `ref` format; `actor` nested; `setLang` with open subscriptions; `/upload` auth by ref only |
| C-ui-007, C-ui-010..C-ui-012, C-ui-014..C-ui-016, C-ui-019, C-ui-020, C-ui-024, C-ui-025, C-ui-030..C-ui-032, C-ui-036..C-ui-039 | 34, 34-02-xx, 34-03-01, 34-04-xx | No cap on user keys; connect subscribes every `$introspect`; `driver` group with one device; meta line source; failed/stopped mapping; tone text; `<system>:info` GET vs SUBSCRIBE; Logs levels vs six; polling overlap; remove warning from `links`; backoff vs 30 s page; `fixed` app instance; deep link to a missing app; `config: unknown` casts; relative time needs a clock; 500-line cap vs line size; progress race; Console timeout clamp |
