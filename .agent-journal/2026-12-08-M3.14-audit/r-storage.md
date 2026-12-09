# r-storage — every write path, flash wear, backup size, growth (wave 3)

Scope: what the design writes to disk, how often, how much it grows, what wears the flash. Inputs: `b-persist`, `w1-*`, `f-auth`, `b-lifecycle`, and the source docs (cited by §). Every number carries [V] doc, [I] my estimate, [GAP] unknown.
Finding format: id | severity | docs § | finding [tag] | evidence | proposed resolution | decision? Y/N

## 1. Assumptions

Reference deployment as in the brief (§4.4), plus my own fill-ins. Change them and the tables change.

| # | Assumption | Tag |
|---|---|---|
| A1 | Storage: Patron, 8 GB eMMC, soldered, "non-replaceable" (research/appendix/raw-hardware-research.md line 14; research/10-test-kit.md line 120). No TBW, no P/E rating, no FTL in any doc. | [V] size, [GAP] endurance |
| A2 | eMMC wear is readable: Unipi "Storage — erase cycles used [%]" reg 4000 (research/06-register-maps.md §2.4). No in-scope doc reads it (17 has `load` with usage only, 17 §4). | [V] |
| A3 | `node:sqlite` with no pragmas: 10 §6 names no `journal_mode`, `synchronous`, busy timeout (w1-base C-base-004). I assume SQLite defaults: rollback journal, `synchronous=FULL`. | [I] |
| A4 | Physical cost of one commit W(S) = 16 KiB + 2 × S (S = value size). Reason: journal create + write + fsync, page write + fsync, journal delete, ext4 metadata. Not measured. Treat as ±2×; measure with reg 4000 on the target. | [I] |
| A5 | Home mix (120 devices): 30 lights (10 on DALI), 12 window coverings, 6 plug units, 4 climate, 2 ventilation, 2 `thermal-valve-from-output`, 1 persistent timer, rest sensors/switches (no state, 21-03, 21-04: "No state is saved"). 40 rules, 10 of them stateful. | [I] |
| A6 | Daily use: light 8 changes, cover 6 moves of ~30 s, timer 4 runs of 10 min. 3 Inspector/script clients. 1 almanac master. 8 heating zone relays, 2 circuits on the ISM8i. | [I] |
| A7 | Log lines ≈ 300 B NDJSON (07 §3.5 fields). Quiet day 2 000 lines; flapping device 1 line/s. journald costs ≈ 2× the payload (own fields, alignment). | [I] |
| A8 | One plugin package, one npm generation = P MB, P unknown. | [GAP] |
| A9 | Auth: local IdP (`auth.sqlite`); every shell client renews its 10 min access token with `refresh` (30 §6.2, §9.1). | [I] |

## 2. Write paths, one table

"commits/day" = durable fsynced writes. "phys" = commits × W. Growth axis = what multiplies it.

| # | Writer → store | Trigger [V] | Commits/day | Logical size | Phys MiB/day | Grows with | Doc limit | Verdict |
|---|---|---|---|---|---|---|---|---|
| W1 | almanac `run` → `kv.db` | "at each new run", 96 fetches/day (22 §7, §5 table) | 96 | 50 KB | 10.9 | per almanac instance | none (10 states no value limit) | watch |
| W2 | almanac `ring` → `kv.db` | "every hour, and on stop" (22 §7) | 25 | 50 KB | 2.8 | per almanac | none | ok |
| W3 | almanac `warnings`/`air`/`masterConfig` | "at each change/sync" (22 §7) | ~30 | small | 0.5 | per provider change | none | ok |
| W4 | 24 write counts → KV | "saved every 10 min and on stop" (24 §2 line 58) | 145 | `{key,count}[]` | 2.3 | constant | — | watch |
| W5 | 26 relay counts → KV | "every 10 min and on stop" (26 §5.4, §7) | 145 | small | 2.3 | constant (one record?) | — | watch |
| W6 | 26 settings, `season`, `available`, `desired` | before the `SET` answers (26 §7) | ~10 | small | 0.2 | user actions | — | ok |
| W7 | home light/plug/climate/vent `ctx.state` | debounce ≤ 1 write / 5 s / device (19 §3, 21-01 §3.1, 21-02, 21-12) | ~410 | ~100 B | 6.5 | per stateful device × changes | 5 s per device | ok |
| W8 | home window coverings `ctx.state` | `{lift,tilt,moving,…}` at debounce pace (21-06 §3.5) | ~600 (8 per move) | ~100 B | 9.5 | per cover × moves × travel time/5 s | 5 s | watch |
| W9 | home persistent `TimerRelay` | "on every call and while `elapsing`, at the debounce's pace" (21-05 §3) | 480 (4 × 10 min × 12/min) | small | 7.6 | per timer × run length / 5 s | 5 s | watch |
| W10 | thermal valve exercise counter `closedForS` | "saves `{ closedForS }` … at the debounce's pace" (21-08 §3.2); it changes every second | **17 280 per valve** | small | **270 per valve** | per valve, constant, 24 h × 7 d | 5 s | **risk** |
| W11 | rule state → KV | "only if it differs … before the next run starts" (20 §5.5), not debounced | ~200 | unbounded | 3.2 | per stateful rule × runs | rule limit 10 runs/s (20 §5.4) | watch |
| W12 | Inspector user data / `app.config.draft` | on SET; draft: "every edit" is validated, save rate not stated (34-04-04 §6, 34 §5) | ~100 | ≤ 64 KiB | 2.0 | per user × edits | 64 KiB / value only | watch |
| W13 | `auth.sqlite` refresh rotation | refresh tokens "rotated on every use" (30 §6.2), access token 10 min | 432 (3 clients × 144) | ~100 B row | 6.8 | per client | none | watch |
| W14 | `auth.sqlite` IdP sync | poll every `syncS` = 300 s (30 §4.3, config `syncS` line 80) | 288 if it writes each poll | small | 4.6 | constant | — | watch |
| W15 | `main`: apply → secrets + dynamic + revision | per apply, 3 files tmp+fsync+rename (03 §5.2) | ~2 | 5–20 KB | <0.2 | per human apply | `keepRevisions` 20 | ok |
| W16 | `kapsle` log → stdout → journald | every log call (07 §3.3) | — | see §4 | 1.2 quiet, ~52 flapping | per log call | none; queue drop-oldest (07 §3.2) | watch |
| W17 | optional log file `/var/log/kapsle/kapsle.log` | same lines, plain file (07 §3.3) | — | 0.6 MB/day quiet | 0.6 | same | "rotation is logrotate's job" — no stanza shipped | **risk** if enabled |
| W18 | plugin generation build | per install / `plugins sync` (04 §9.2) | rare | P MB × 2 (copy + install) | one-off | per install | 3 generations on disk | ok |
| W19 | DALI KV: `saveDevice` | on commissioning only (18 §11) | ~0 | 200 B | 0 | per gear | — | ok |
| W20 | 1-Wire `store`/`remove` | on adoption only (16 §5) | ~0 | 300 B | 0 | per sensor | — | ok |
| W21 | 27 rainwater `{mode,settings,refillLock}` | before the answer (27 §8) | ~5 | small | 0.1 | user actions + lock events | — | ok |

Arithmetic: W1 `96 × (16 + 2×50) KiB = 11 136 KiB = 10.9 MiB`. W10 `86 400 s / 5 s = 17 280 commits × 16 KiB = 270 MiB per valve per day`. W13 `3 clients × 86 400 / 600 s = 432`.

### Totals (KV + auth, my mix, no valves)

`≈ 59 MiB/day ≈ 1.7 GiB/month ≈ 21 GiB/year` of physical writes [I]. Of that the almanac is 24 % (W1+W2), cover/light/timer state 39 %, auth 19 %, the 10-min counters 8 %.
With the 2 thermal valves of A5 and W10 as written: `+540 MiB/day = +15.8 GiB/month = +190 GiB/year` — 9× the rest together. Remove them and nothing else is above 11 MiB/day.
Doc's own claim "20-year size: constant" (22 §7) is true for bytes stored. It is not true for bytes written: W1+W2 alone are `13.7 MiB/day × 7 300 d ≈ 98 GiB` over 20 years [I].

Context for the number: 8 GB eMMC [V]; endurance unknown [GAP]. 21 GiB/year is ≈ 2.6 full-device rewrites a year. That is small for SLC-mode or good MLC eMMC and not small for cheap TLC with write amplification on 4 KiB fsyncs. I cannot call it safe or unsafe without the part's rating. Verdict for the baseline: **watch** until reg 4000 is read after 30 days on the test PLC.

## 3. Growth per month (stored bytes, not writes)

| Store | Steady size now | Growth / month | Bounded by | Verdict |
|---|---|---|---|---|
| `kv.db` live data | home 125 KB (120 records × 0.5 KB, 40 rules × 1 KB, state, hierarchy), almanac 120 KB, DALI/1-Wire 7 KB, 24/26/27 < 10 KB, Inspector ~100 KB ⇒ **≈ 0.4 MB** [I] | ≈ 0 apart from user actions | nothing | ok |
| `kv.db` file | live + free pages. Replacing 50 KB values reuses pages; no `VACUUM`/`auto_vacuum` stated (A3) ⇒ ~1 MB [I] | ~0 | nothing | ok |
| RAM mirror | everything resident (10 §8): ≈ 1–2 MB parsed [I] | ~0 | nothing | ok now, **unbounded** by design (see §5) |
| `kv.secrets.db` | Matter keys only (10 §7); none in reference | ~0 | — | ok |
| `auth.sqlite` | directory + sessions + keys + PIN hashes + counters + issues (30 line 395) ≈ < 1 MB | sessions: 432 rotations/day; reuse detection (RFC 9700, 30 §6.2) needs the previous token hash kept. If kept to session expiry (30 d): 13 000 rows × ~100 B ≈ **1.3 MB steady**. If never purged: 1.3 MB/month [I] | no purge rule in 30 [GAP] | watch |
| config | dynamic file 5–20 KB, revisions `keepRevisions` (default 20) × same ≈ 0.1–0.4 MB; secrets pruned with revisions (03 §5.2 step 4) | 0 | `keepRevisions` — `uint16 min 1` (02 line 202), **no max** | ok |
| plugins | current + previous (+ next while staged): 2–3 × P [GAP] | 0 | 04 §9.2 deletes older | ok |
| journald | payload 0.6 MB/day quiet ⇒ ~1.2 MB/day stored ⇒ 36 MB/month until the cap. systemd default cap is a share of the filesystem (≈ 10 %, ~800 MB on 8 GB) [I]; kapsle docs set none. Flapping device: ~1.5 GB/month, so the cap is reached in ~2 weeks and then it rotates (constant write, constant size) | bounded only by systemd config | `Storage=` not set by any doc (no `journald.conf` in the repo) [GAP] | watch |
| `kapsle.log` file | 0.6 MB/day quiet = 18 MB/month; flapping 26 MB/day | **unbounded** unless logrotate runs; none is specified | **risk** (only if `logging.file` is set) |
| backup tarballs | see §6 | each run | user | — |

## 4. Log volume (journald, file)

- Levels default `info` (07 §3.3 yaml). `warn` is "a device unreachable, still retrying" (07 §3.6). Nothing says "log once per state change". A Modbus device that is down and polled once a second logs 86 400 lines a day: `86 400 × 300 B = 26 MB/day` payload, ~52 MB/day in the journal [I].
- 07 §3.2 bounds the queue (drop-oldest) so a log call never blocks; it does not bound disk. No per-instance rate limit, no dedupe [GAP].
- `trace`/`debug` "off by default in production". One Modbus transaction's raw bytes at `trace` (07 §3.6): 120 devices × 1 Hz × ~100 B = 12 kB/s = 1 GB/day. A tester who switches level to `trace` on the PLC eats the journal cap in under an hour [I].
- Logs app read path (2 s poll, `LogQuery`) reads the journal; it does not write. Its cost is r-fanout's.

## 5. What is unbounded (name list)

1. **KV value size, key count, namespace count.** 10 §3, §8: none. Only the Inspector has 64 KiB per value (34 §5) and no key-count cap (b-persist P-09, w1-base C-base-005). The whole DB is resident (10 §8), so growth costs RAM first, flash second.
2. **Orphan namespaces.** Rename or removal of an instance "goes with it" (10 §2) but no operation deletes rows; `delete` and `list` see only the caller's namespace. A removed driver's rows stay on disk and in RAM forever [I].
3. **Removed app instance data** "stays until cleaned" (34-04-04 §9); nobody cleans (P-09).
4. **Rule state and template state size** (20 §5.5, 19 §3): "opaque", no cap.
5. **`app.config.draft`**: ≤ 64 KiB per write, rewritten whole; save rate unstated.
6. **`auth.sqlite` rows**: sessions, rotated-token hashes, failure counters, `issues` (30 line 395). No retention rule.
7. **`kapsle.log` file**: logrotate named, not configured (07 §3.3).
8. **journald**: capped only by systemd defaults, not by us.
9. **`keepRevisions`**: no upper limit (02 line 202).
10. **Backups**: where `tar` writes is not stated (03 §5.3). On the same eMMC each run adds the full archive.
11. **Write frequency of anything saved "at the debounce's pace"** (W8–W10): bounded per device, not per day.

## 6. Backup size (03 §5.3)

Contents by the tar example `tar czf … /etc/kapsle/config.yaml /var/lib/kapsle` [V]: config files, revisions, `config.secrets.yaml` in clear, `kv/kv.db` + `kv.secrets.db`, `auth.sqlite` (and `-wal`/`-shm` if WAL), `plugins/` with every generation, Matter fabrics, node key, TLS keys, hashed sessions. Not: `/etc/kapsle/autogen*.yaml`, hardware definitions.

| Part | Raw size [I] |
|---|---|
| config + revisions + secrets | 0.1–0.5 MB |
| `kv.db` (live 0.4 MB + free pages) | ~1 MB |
| `auth.sqlite` | < 1–2 MB |
| plugins: current + previous (+ next) | 2–3 × P [GAP] |
| total | ≈ 3 MB + 2P. With P = 20 MB: ~45 MB raw, ~15 MB gzipped |

Plugins dominate. They are reproducible from `packages` (04 §9.5) and the tar copies them anyway (b-persist P-03). One-line fix: backup list excludes `plugins/` and says "restore, then `kapsle plugins sync`".
Hot copy: 03 §5.3 says stop the daemon or `sqlite3 .backup`. The `tar` example does stop it. A copy of a live `kv.db` taken while a 50 KB `run` write is in flight can hold a hot journal; the doc already tells the admin to stop. Fine.

## 7. What wears flash (and what wears something else)

**Wears the PLC's eMMC (non-replaceable [V]):**
1. Small fsynced SQLite commits (A3, A4): W10 ≫ W1 > W8/W9 ≈ W13 ≈ W7.
2. Large value replacement: W1, W2 — 50 KB × 2 (journal + db) per commit.
3. journald / log file: W16/W17, worst under a flapping device or `trace`.
4. npm generation builds (W18) and CI churn (research/10-test-kit.md says CI on the rig controller wears eMMC; out of scope but the same rule).
5. Config applies: negligible.

**Does not wear the eMMC but is wear in the docs:**
- Heating relays (Patron SPST-NO, "up to 100 000" electrical cycles [V research/matter/09 §190]): `8 relays × 40/day max = 320 switches/day`; at the budget 6 000/season ≈ 16 years [V 26 §5.2]. Typical 20/day ⇒ 160/day. Restart adds up to one switch per relay (C-hdrv-036). A restart loop is not stopped: the rolling window is not restored (§8 R-sto-005).
- Wolf BM-2 EEPROM, limit unknown (24 §5.2 "Wolf states no write limit"; 100 000 is the doc's own planning number). Budget 48/day/datapoint. 26 writes "at most every 30 min per circuit" (24 §5.2 table) ⇒ `1 440 / 30 = 48/day`. So 26 can never reach the 48-cap by design: the cap is a backstop against a bug only [V arithmetic]. Real use: a 0.5 K step change a few times a day ⇒ < 10/day/circuit [I].
- DALI ballast non-volatile memory, via 18 §10.1 re-push (see R-sto-003). Endurance [GAP].

## 8. Findings

R-sto-001 | **major** | 21-08 §3.2, 19 §3, 10 §6, §9 | `thermal-valve-from-output` saves `closedForS` "at the debounce's pace"; the value changes every second, so each valve commits 17 280 times a day, 270 MiB/day physical each, and does so forever. Same shape in 21-05 §3 (persistent timer: 120 commits per 10-minute run). [V text, I arithmetic] | 21-08 §3.2: "the template saves `{ closedForS }` through `ctx.state` at the debounce's pace (19 §3)"; 19 §3: "written at most every 5 s" | Save a counter at coarse pace: `ctx.state.save` at most every 10 min + on stop/drain, like 24 §2 / 26 §5.4. Or persist the *start time* (wall clock) of the closed interval and compute `closedForS`. Add a rule to 19 §3: "a state that changes continuously is never saved on the debounce; a save has a floor interval of 60 s". For timers: save on call and at expiry only; `remainingMs` is recomputed from the saved end (monotonic is lost on restart, so save `remainingMs` on pause/stop only). | Y

R-sto-002 | **major** | 10 §6, §9 | The whole durability story is "sqlite, then mirror, then answer" (10 §9), but nothing sets `journal_mode`, `synchronous`, `auto_vacuum`, `busy_timeout` (C-base-004). Cost per commit is 3–6× logical on eMMC and differs by 2× depending on the choice. [V gap, I numbers] | 10 §6 shows only the table; 10 §9 "This ordering is the whole durability story" | State the pragmas: `journal_mode=WAL`, `synchronous=NORMAL` is the usual flash-friendly choice and loses at most the last commits on power cut; or keep `FULL` and say why. One line in 10 §6. Add a value-size ceiling (suggest 256 KiB) and a "writer must coalesce" rule to 10 §3. | Y

R-sto-003 | **major** | 18 §10.1, §11, 19 §3, 21-01 §3.1 | The DALI re-push has no stated source for `intensity`. If a coder persists intensity so there is something to push, the 5 Hz `up`/`down` loop (18 §9.3, `scheduleRepeating(… 200ms …)`) writes KV on every step: `5 × 16 KiB = 80 KiB/s`, ~0.8 MiB per 10 s gesture, 6.6 GiB if a gesture ran all day. The home layer is safe (debounced 19 §3); the driver layer is not. Separately, a re-push writes ballast non-volatile memory: 20 gear × ~8 fields = ~160 STORE-type commands per instance start; since most drivers have no `reload`, every config change restarts the instance (b-lifecycle L-016), so 160–320 NVM writes a day on a busy week [I]. [V gap, I numbers] | w1-bus C-bus-044: "dimming at 5 Hz means flash writes"; 18 §10.1: "re-pushes its last-known `intensity`/`fadeTime`/…"; 18 §9.3 | Rule in 18 §10.1/§11: the KV record holds configuration only (`label`, `fadeTime`, `fadeRate`, `groups`, power-on/failure level), written on change, never `intensity` and never from the traffic tap. At start push only what differs from a read-back (`queryFadeTime`…) or only when the gear reports `power failure` (DALI query status bit). Cap re-push at configuration. This also fixes L-015. | Y

R-sto-004 | minor | 22 §7, 10 §8 | `run` (50 KB) is rewritten 96×/day (10.9 MiB/day). It can be re-fetched from Open-Meteo at the next start; keeping it on disk only helps when the provider is down at boot. `ring` hourly is fine (loss ≤ 1 h refilled by `past_days`, 22 §4.6). [V, I] | 22 §7 "`run` … at each new run"; 22 §8 "KV not reachable … filled from `past_days`" | Write `run` with the hourly `ring` write and on stop (4× fewer), or only when `issuedAt` changes by more than the model's own update (Open-Meteo updates hourly, not every 15 min). Change "20-year size: constant" to "bytes stored constant; written ≈ 5 GiB/year". | Y

R-sto-005 | major | 24 §2 line 58, §5.2; 26 §5.4, §7; w1-hdrv C-hdrv-004 | Wear budgets (48/day datapoint, 40/day relay) are saved as counts every 10 min. A count cannot rebuild a rolling 24 h window and up to 10 min of counts die on a crash. After a restart the window is empty, so a restart loop is not limited by the budget whose only purpose is wear; every restart also costs up to one switch per relay (C-hdrv-036). The 10-min save is unconditional as written: 145 commits/day each, ~4.6 MiB/day for two identical idle records. [V, I] | 24 line 214 "KV not reachable | counts start from 0"; 26 §5.4 "saved in KV every 10 min and on stop" | Save `{ key, writes: [epochMs…] }` (≤ 48 entries) only when it changed, plus on stop. Use wall clock (07 §4.1 monotonic is gone after restart). After a start without a record assume the budget used for the day for relays (fail-safe, 26 R6). | Y

R-sto-006 | major | 03 §5.3, 10 §7, 30 §6.2, §3.1 | The backup answers two storage questions badly: (a) it tars `plugins/` (2–3 × P, rebuildable); (b) the node key, `auth.sqlite`, sessions are not in the prose list (P-02, P-03). Size is 3 MB + 2P, which is fine, but nothing says where the archive goes. On the same eMMC every run writes the whole archive. [V, I] | 03 §5.3 `tar czf kapsle-$(date +%F).tgz /etc/kapsle/config.yaml /var/lib/kapsle` | Say: archive goes off-box (`/var/lib` is not a target); exclude `/var/lib/kapsle/plugins` and restore with `plugins sync`; list `auth.sqlite`. | Y

R-sto-007 | major | 07 §3.3, 07 §3.6, 17 §7 | No volume control on logs: no rate limit, no dedupe of repeated `warn`, no `logrotate` stanza, no `journald` limit set by the package. A device that is down logs 1 line per poll: 26 MB/day payload, ~52 MB/day in the journal; `trace` ~1 GB/day. File sink is unbounded without logrotate. [V gap, I numbers] | 07 §3.3 "rotation is `logrotate`'s job, not ours"; 07 §3.6 `warn` = "a device unreachable, still retrying" | (1) Rule in 07: "log a state change once, repeat at most every 10 min with a count". (2) The Debian package ships `/etc/logrotate.d/kapsle` (weekly, 4 × size 20M, compress) and `/etc/systemd/journald.conf.d/kapsle.conf` with `SystemMaxUse=100M`. (3) Refuse `trace` without a time limit (auto back to `info` after 10 min). | Y

R-sto-008 | minor | 34-04-04 §6, 34 §5, 33 §7 | Draft save rate is unstated. The draft (≤ 64 KiB, rewritten whole) is checked "every edit"; if each edit saves, typing in a field commits 64 KiB × 2 per keystroke. Adds a security leak too (P-05). [GAP] | 34-04-04 line 74 "Every edit runs `checkValue`"; line 101 "Where it lives: … user data `app.config.draft`" | Save on leaving the field or after 2 s idle, never per keystroke; or keep the draft in `localStorage` only (also fixes P-05). | Y

R-sto-009 | minor | 30 §6.2, §4.3 | `auth.sqlite`: 432 refresh rotations/day plus a sync every 300 s. Whether the poll writes when nothing changed is not stated; RFC 9700 reuse detection needs old token hashes and no purge rule exists. Rows grow ~1.3 MB/month if never purged; commits 432–720/day. [I, GAP] | 30 §6.2 "rotated on every use; reusing an old one revokes the session"; 30 line 395 | Say: sync writes only a diff; rotated hashes are purged at session expiry; sessions and `issues` have a cap (e.g. 1 000 rows) with oldest-out. Pragmas as R-sto-002. Also consider a longer access token (10 min is the cost driver; 60 min = 5× fewer). | Y

R-sto-010 | minor | 10 §2, 10 §3, 34-04-04 §9 | No way to delete a namespace or list namespaces. Orphans of removed instances (and of a renamed ws api, P-07) stay in `kv.db` and RAM. [I] | 10 §2 "its whole namespace goes with it" vs the six methods in 10 §3 | Add `kv:purge(namespace)` (administer) or let `main` delete the rows when an instance entry is removed from config and the reload plan says so; list orphans in `$health`. | Y

R-sto-011 | minor | 17 §4, research/06 §2.4 | The platform provides eMMC erase-cycle % (reg 4000) and "good blocks" (reg 4001); the system driver exposes usage but not wear. Without it nobody sees the damage in R-sto-001..007 until failure. [V reg, GAP use] | research/06-register-maps.md §2.4 "Storage — erase cycles used [%]" | Add a `storage.wear` reading to 17 §4 (or an `unipi.storage` device in 12 §11's catalogue, which already lists `storage`: w1-base T-12-026) with an Issue at 80 %. | Y

R-sto-012 | minor | 02 line 202, 03 §5.2 | `keepRevisions` has `min: 1` and no `max` (uint16). 65 535 revisions × 10 KB = 650 MB on eMMC; each apply copies the file. [I] | 02 line 202 `keepRevisions: Values.uint16({ min: 1, default: 20 })` | `max: 200`. | N

R-sto-013 | minor | 10 §8, 20 §5.5, 19 §3, 34 §5 | No size or count limit inside KV except one 64 KiB Inspector cap, so any plugin can fill RAM and flash (rule state, template state, user data). C-base-005. [V] | 10 §8 "no eviction, because everything stays resident" | One limit in 10 §3: value ≤ 256 KiB, keys ≤ 10 000 per namespace, answers `bad-payload`/`limit-exceeded`. | Y

## 9. Hand-offs, answered

| Hand-off | Answer |
|---|---|
| b-persist backup contents | §6. Includes secrets in clear, node key location unclear (P-02), `plugins/` copied needlessly. Size 3 MB + 2P. R-sto-006. |
| `auth.sqlite`, secrets db, node key | `auth.sqlite`: W13/W14, §3, R-sto-009. `kv.secrets.db`: Matter keys only, 0 writes in reference (10 §7). Node key: one write at install; home unclear (P-02), so backup coverage unclear. |
| Inspector user data `api.<apiId>` | W12, R-sto-008, R-sto-010, R-sto-013. Small, ≤ 64 KiB per value, no key cap. |
| DALI restart re-push (w1-bus, b-lifecycle) | R-sto-003. No flash write per dim step *as written* (only `saveDevice` persists, 18 §11). A coder fixing the missing source of `intensity` could create one. Re-push writes ballast NVM on every instance start. |
| C-dev-001 state saved ≤ every 5 s | W7–W10. The 5 s debounce bounds a device to 17 280/day. Fine for events (W7, ~410/day). Wrong for anything that changes continuously (W9, W10, R-sto-001). It does not protect against crash within 5 s (a safety issue, not storage). |
| C-hdrv-004 rolling 24 h as counts | R-sto-005. |
| 24/26 budgets (48 / 40) | §7. 48 = 26's own maximum (1 440 / 30 min). 40/day relay budget is only effective if the window survives a restart. |
| Almanac 72 h ring buffer in KV | W1/W2, R-sto-004. Ring is fine. `run` is the heavy one. |
| Config revisions | W15, §3, R-sto-012. Bounded and cheap. Refs only, secrets pruned (03 §5.2). |
| npm generations | W18, §3. 2–3 × P on disk, one-off writes. P unknown [GAP]. |
| Logs / journald | §4, R-sto-007. |
| `kv` keeps everything in memory (F-013) | Live data ≈ 0.4 MB, RAM ≈ 1–2 MB: fine today. Unbounded by design (§5, R-sto-013). F-013's own point (secrets in the draft end up in the normal `kv.db` and in the mirror and backup) is real; storage side: R-sto-008. |

## 10. Verdict summary

| Item | Verdict |
|---|---|
| Baseline write load 59 MiB/day (21 GiB/year) | watch |
| Continuous-state saves (W10, W9) | **risk** |
| DALI intensity/KV and ballast NVM | risk if coded as the doc implies; watch otherwise |
| Almanac `run` | watch (cheap fix) |
| Counters every 10 min | watch (cheap fix, also needed for correctness) |
| Logs/journald | risk if flapping or `trace`; watch otherwise |
| Config revisions, secrets, generations | ok |
| KV memory | ok now; unbounded |
| Backup size | ok; content wrong (P-01..P-03) |

## 11. Checked and consistent

- Write order sqlite → mirror → answer (10 §9) and its users (19 §5.1, 24/26/27 "persisted before the answer"): consistent; storage cost is the only issue.
- Config write order (03 §5.2): each file atomic, 3 fsyncs per apply, pruning bounded by `keepRevisions`; secrets pruned with revisions.
- Almanac keys and sizes (22 §7) match 22 §4.6; ring refill from `past_days` bounds the loss of an hourly write.
- 24's ≤ 48/day and 26's "at most every 30 min per circuit" agree arithmetically (1 440 / 30 = 48).
- Relay wear table (26 §5.2): `40 × 150 d = 6 000` per season, `100 000 / 6 000 ≈ 16 yr`: correct.
- 25 and 21-03/04/08 (leak)/09/11/13 write nothing; 11/12/13/14/15 write nothing (grep for KV).
- 19 §5.1 device counter and bundle `batch`: rare writes.
- Logging queue is bounded drop-oldest (07 §3.2); the stdout sink cannot be turned off, so a startup failure is always visible.
- Plugin generations: `current` never changed while running, older deleted at start (04 §9.2): disk bounded at 3.
