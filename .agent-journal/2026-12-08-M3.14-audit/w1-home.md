# w1-home — traits and coder findings: 19, 20, 21 (index), 21-01 … 21-05

Read in full: 19, 20, 21 (index), 21-01 … 21-05. Working tree. Memo text not used.
Format: brief §4.1 (traits), §4.2 (coder findings).

## Traits

T-19-001 | 19 §1 | home,drv | config,home | `local` is the whole static config of the home driver; devices, remotes, rules, hierarchy are KV user data | `local`
T-19-002 | 19 §1 | home,drv | home,config | Devices are never declared in config; created, edited, removed only through `manage` endpoints at runtime | `manage`, `createDevice`
T-19-003 | 19 §1 | home | home,naming | A device has one origin: `local` (template or none), `matter` (own controller), `remote` (peer's `exposed` device) | `DeviceOrigin`, `origin`
T-19-004 | 19 §1, §6, §7 | home,drv | home,lifecycle | Home driver owns a Matter controller and peer links besides KV data; all share one failure domain | `RemoteLink`
T-19-005 | 19 §1 | home,api | home | One DeviceType→Matter table lives in `@kapsle/driver-home/matter-map`, imported by this driver's controller and by 37 | `matter-map`
T-19-006 | 19 §1 | home,api | home,values | Each DeviceType carries every value a Matter attribute needs, so 37 projects it with no device state of its own | 
T-19-007 | 19 §2.1 | home | values,home | Every DeviceType spreads `CommonFields`: name, userLabels, info, reachable, origin, exposed, controllable, optional identify and battery | `CommonFields`
T-19-008 | 19 §2.1 | home,drv | persist,home | A `SET` on `name`/`userLabels` persists the `DeviceRecord` before it answers, then emits | `name`, `userLabels`
T-19-009 | 19 §2.1 | home | access,home | `exposed:false` hides a device from 37 and peers; `controllable:false` hides control in Home UI; neither hides it from rules or Inspector. Both default true | `exposed`, `controllable`
T-19-010 | 19 §2.1 | home | home | `identify` is bound by origin: local when an `indicator` role has a source or the template identifies itself (lights); else listed in `unbound` | `identify`, `unbound`
T-19-011 | 19 §2.1 | home | home | `battery` is bound for `matter` nodes with a battery Power Source and for `remote` when the remote has it; never for `local` | `battery`
T-19-012 | 19 §2.2 | home,api | values | No home DeviceType declares `'@'`; a whole device is one `GET returnFields:'*'` plus one `SUBSCRIBE` on its tail | `returnFields`
T-19-013 | 19 §2.2 | home | values,home | Every reading and channel is `subscribe:true`; source staleness is never a field, it folds into `reachable` | `reachable`
T-19-014 | 19 §2.3 | home | config,home | Behaviour/assembly settings are template-declared, stored in `DeviceRecord.settings`, edited only via `manage`; a visible one is also a read-only `reading` | `settings`
T-19-015 | 19 §2.4 | home,api,ui | config,values | A form per kind is a `ValueSchema` built from `Selection` roles/slots using ref types `home.source` and `home.device` | `Selection`, `home.source`, `home.device`
T-19-016 | 19 §2.4 | home | values,config | Form decode fills defaults then `checkRefs`; failures answer `invalid-sources`/`invalid-settings`/`invalid-slots`/`invalid-options` before any persist | `checkRefs`
T-19-017 | 19 §3 | home,plug | config,home | A template is a `home-template` plugin: `kind`, `deviceType`, `roles`, `settings`, `state`, `product()`, `assemble()` | `AssemblyTemplate`
T-19-018 | 19 §3 | home | home | A role names its sources by DeviceType only; `max>1` sources form one physical device; `reachable` needs all; SET goes to each, no rollback | `Role`
T-19-019 | 19 §3 | home | home,config | `assemble()` returns handlers for the type's own fields plus `identify`; a handler for any other `CommonKey` is rejected at resolve | `assemble`
T-19-020 | 19 §3 | home | home,config | A source on another PLC is `{ url, address }`, reached over one `RemoteLink` per `url` per driver instance | `RemoteLink`
T-19-021 | 19 §3 | home | persist,time,res | Templates persist only via `ctx.state`; `save` is debounced, at most one write per 5 s, flushed on stop/drain | `ctx.state`, `save`
T-19-022 | 19 §3 | home,drv | msg,home | Handlers answer from memory; `onGet` returns the last known value, never a source round trip | `onGet`
T-19-023 | 19 §3 | home,msg | msg,home | A `SET` to a source that is down throws `SourceUnreachable`, is answered `unreachable`, is never queued or replayed | `SourceUnreachable`
T-19-024 | 19 §3 | home | home | A template with no roles is virtual and always `reachable`; no cycle check among home-to-home sources | `timer`
T-19-025 | 19 §4 | home,plug | config,home | A bundle is a `home-bundle` plugin; user picks only the anchor; members are created whole-or-nothing and become ordinary `local` devices with `bundle` set | `TemplateBundle`, `bundle`
T-19-026 | 19 §4 | home | home | `ctx.peer(member, type)` gives a bundle member a `RemoteDevice` on another member; a peer never counts toward `reachable` | `peer`
T-19-027 | 19 §5.1 | home,drv | persist,naming | Device tails are `device.<origin>.<n>`, `n` from one counter per instance in KV, never reused; remote tails are `device.remote.<remoteId>.<driverId>.<tail>` | `device.local.17`
T-19-028 | 19 §5.1 | home | naming,persist | A tail never changes: not on `updateDevice`, not when a Matter bridge renumbers endpoints | `tail`
T-19-029 | 19 §5.1 | home,drv | lifecycle,persist | `configure()` replays every stored record and binds it whether or not its sources are up; start order never matters | `configure`
T-19-030 | 19 §5.1 | home,drv | persist,lifecycle | Every write persists the record first, then binds/re-binds/unbinds; `sources`/`settings` change re-binds under the same tail | `bindDevice`
T-19-031 | 19 §5.1 | home | persist | Bundle and its members are written in one KV `batch`; a bundle is never re-resolved after creation | `batch`
T-19-032 | 19 §5.2 | home | home,values | `reachable` is computed per origin and emits only on a flip; local uses one `watchDevice` per source with `matchesDeviceType` | `watchDevice`
T-19-033 | 19 §5.3 | home | home | `status` is `ok`|`unreachable`|`missing`; `missing` keeps record and tail, never auto-removed | `DeviceStatus`
T-19-034 | 19 §6 | home | home,persist,sec | One Matter controller on its own fabric, no BLE; storage is a KV `StorageDriver`, keys `sensitive`, multi-key via `batch` | `StorageDriver`, `commission`
T-19-035 | 19 §6 | home | naming,home | Matter identity is `BridgedDeviceBasicInformation.uniqueId` when present, else endpoint number; unknown type is stored, never bound | `uniqueId`
T-19-036 | 19 §6 | home | home,msg | Matter `SET` stores and emits the requested value at once, answers after device ack; no session → `unreachable`; status error → `bad-payload` | `SourceUnreachable`, `RejectedPayload`
T-19-037 | 19 §6 | home | home | A `null` Matter value makes the device not `reachable`; the field keeps its last value | `reachable`
T-19-038 | 19 §6 | home | home,persist | `name`, labels, `product` are copied from the Matter node at commissioning, then are this driver's and never written back | `NodeLabel`
T-19-039 | 19 §6 | home | home | `unpair` calls `decommission()`; if unreachable, `delete()` drops locally and answers `decommissioned:false` | `unpair`
T-19-040 | 19 §7 | home,api | home,config | A remote is another kapsle's home driver; every `exposed` device of any origin is imported automatically; `RemoteRecord` holds no credentials (node key, 30 §11.2) | `RemoteRecord`
T-19-041 | 19 §7 | home | config,lifecycle | Remote `kapsleVersion` from hello must be in `{min,max}` fixed in code, else link stays down and `listRemotes` says `incompatible` | `kapsleVersion`
T-19-042 | 19 §7 | home | home,access | Imported `exposed = overrides.exposed ?? remote.exposed`; `controllable = remote.controllable && overrides.controllable !== false` | `overrides`
T-19-043 | 19 §7 | home | home | Loops and duplicate imports between PLCs are the admin's to avoid with `exposed`; nothing detects them | `exposed`
T-19-044 | 19 §8 | home,api,ui | msg,home | All management is fields of one device `manage` (kind `home.Manage`): `home:manage.<method>`, one args struct each | `manage`, `home.Manage`
T-19-045 | 19 §8 | home | msg,values | Every management method validates before persisting and answers `domain-error` with an `errorKinds` entry, never a throw | `domain-error`
T-19-046 | 19 §8 | home,auth | access | List methods and `hierarchyRev` are `view`; zone and remote methods are `call:'administer'`; every other method is `manage` | `administer`, `manage`
T-19-047 | 19 §8 | home,api | home,access | Home API relays `updateDevice` (not `sources`/`settings`), Matter, `updateBundle`/`listBundles`, hierarchy, rules, `$refs`; not create/remove device or remotes | Home API
T-19-048 | 19 §8 | home | home,persist | `removeDevice` works for `local` or `missing` devices only; present `matter`/`remote` leave via `unpair`/`removeRemote`; rules never block removal | `removeDevice`
T-19-049 | 19 §9 | home,auth | naming,access | Zone `id` is admin-chosen and site-wide; grants name `zone:<id>`; room in ≤1 zone, device in ≤1 group; `zone-cycle` refused | `Zone`, `zone:<id>`
T-19-050 | 19 §9 | home,api,ui | home,msg | `hierarchyRev` (`uint32`, subscribed) is +1 on every change of what `listHierarchy` answers; client re-reads | `hierarchyRev`, `listHierarchy`
T-19-051 | 19 §9 | home | home | `attachRemote` mirrors a remote zone/room/group read-only, following the remote; attached zone keeps the remote id (`duplicate-zone`); `zone-parent-differs` warning | `attachRemote`, `Mirror`

T-20-001 | 20 §1 | home | home | Rules act only on home devices of any origin, including `exposed:false`/`controllable:false`; never on plain driver-kit devices | 
T-20-002 | 20 §1 | home | home,time | A rule runs on the PLC that stores it; no delays, timers or scheduling inside a run — waiting is a `TimerRelay` | `TimerRelay`
T-20-003 | 20 §2 | home,plug | config | A rule kind is a `home-rule` plugin: `kind`, `meta`, `triggers`, `actions`, `options?`, `limit?`, `run(ctx)`; ≥1 trigger and ≥1 action slot | `RuleKind`, `home-rule`
T-20-004 | 20 §2.1 | home | config,home | Five built-in kinds: `toggle-on-press`, `dimmer-on-longpress`, `one-button-window-cover`, `on-and-set-delay-off`, `delay-off` | `delay-off`
T-20-005 | 20 §2.1 | home | home,config | Button slots set `fields:['switch']`; `delay-off` timer slot sets `fields:['elapsed']` | `fields`
T-20-006 | 20 §2.1 | home | config,values | `toggle-on-press` option `event` ∈ shortRelease|initialPress|multiPressComplete (default shortRelease); `presses` uint8 min 1 default 1 | `event`, `presses`
T-20-007 | 20 §2.1 | home | config,home | `on-and-set-delay-off` option `method` ∈ start|restart|add|toggle (default restart); delay is the timer's own `defaultMs` | `method`, `defaultMs`
T-20-008 | 20 §3 | home | config | `Slot extends Selection` plus engine-only `fields`: omitted = every non-Common field, `'*'` = all incl. `reachable` | `Slot`, `fields`
T-20-009 | 20 §3 | home | config | A device appears at most once per slot; a device option is a `home.device` ref that never triggers and is read-only | `home.device`
T-20-010 | 20 §4 | home | values | `RuleContext` devices are frozen snapshots of last known values taken when the run starts; `set`/`call` are fire-and-forget | `RuleContext`, `ActionDevice`
T-20-011 | 20 §4 | home | msg,values | `set`/`call` check payload against the codec at once (bad payload throws, run errors), then dispatch through the device's own handler in call order | `lastActionError`
T-20-012 | 20 §4 | home | home | A write to a device that is also in a trigger slot triggers a new run, queued behind the current one | 
T-20-013 | 20 §5.1 | home | time,res | One run at a time per rule; one FIFO queue per RuleSet; queue holds 16 triggers, oldest dropped | `ruleSetId`
T-20-014 | 20 §5.2 | home | time,res | `run` has a 100 ms deadline; overrun is an error and the run's action handles go inert | 
T-20-015 | 20 §5.3 | home | home | A throw or missed deadline is logged, kept as `lastError`, state discarded, dispatched writes stay (no rollback) | `lastError`
T-20-016 | 20 §5.4 | home | time,res | Trigger limit `{runs,perMs}`: kind default overridden by `RuleRecord.limit`, else `{10,1000}`; over-limit triggers dropped, rule `throttled` | `TriggerLimit`
T-20-017 | 20 §5.5 | home | persist,res | Rule state is JSON-shaped, written to KV only when its encoded form differs, before the next run; `updateRule` keeps it | `ctx.state`
T-20-018 | 20 §5.6 | home | lifecycle,values | The first value a subscription delivers is a baseline, never a trigger; a restart triggers nothing | baseline
T-20-019 | 20 §5.6 | home | msg,values | Coalesced subscriptions may skip values; functions must tolerate it; `switch.lastEvent.seq` shows a gap | `seq`
T-20-020 | 20 §6 | home | persist,naming | `RuleRecord.id` is `crypto.randomUUID()`, opaque; each record and each rule state is its own KV key; devices referenced by tail only (weak) | `RuleRecord`
T-20-021 | 20 §6 | home | persist | Removing a RuleSet clears `ruleSetId` on its rules in one `batch` | `RuleSetRecord`
T-20-022 | 20 §7 | home,auth | access,sec | A rule whose action slot takes a type with `access.proof` needs `by.level === 'l2'` at `createRule`/`updateRule`, else `consent-needed` | `consent-needed`, `proof`
T-20-023 | 20 §7 | home,auth | access,sec | `consent = { by, at }` is stored; an update changing `actions` or `options` needs consent again; rename/disable keeps it | `consent`
T-20-024 | 20 §7 | home,api,auth | access | `by` is an `actor` argument that the api overwrites with its caller (29 §5) | `by`, `Actor`
T-20-025 | 20 §8 | home | home | Rule `status` is computed, never stored: `device-removed`, `disabled`, `errored`, `throttled`, `ok`; first matching row wins | `RuleStatus`
T-20-026 | 20 §9 | home,api | msg,home | Rule methods are fields of `manage`; errorKinds `unknown-rule-kind`, `unknown-rule`, `unknown-rule-set`, `invalid-slots`, `invalid-options`, `consent-needed`; `ruleKind` never changes | `createRule`, `updateRule`

T-21-001 | 21 §1.1 | home,api | values | Natural units in the codec: temperature °C, illuminance lx, humidity % all `float32`; 37 converts to Matter encodings | `unit`
T-21-002 | 21 §1.1 | home | values | Kept in Matter units: cover/closure position `uint16` 0.01 % closed (0=open), light `level` 1–254, colour temp mireds | `position`
T-21-003 | 21 §1.1 | home | values | Measured % is `float32`; commanded or computed % is `uint8`; unit goes in the name when not obvious (`remainingMs`, `holdTimeS`) | `remainingMs`
T-21-004 | 21 §1.2 | home | values | A value that may be unknown is `optional` (absent = unknown); `'unknown'` enum value only for a main state shown as such | `optional`
T-21-005 | 21 §1.3 | home | values,msg | Moving shape `{ current?, target, motion? }`: `target` at once on SET, `current` once a second while moving and at stop | `target`, `current`, `motion`
T-21-006 | 21 §1.4 | home | values,msg | Events are values `{...payload, seq:uint32 +1, at}`; a `seq` gap means coalescing; no value until the first event | `seq`
T-21-007 | 21 §1.5 | home | time,res | Countdowns (`onForRemaining`, `remainingS`, `remainingMs`): 0 = not running, frozen while paused, emit on change and once a second | `remainingMs`
T-21-008 | 21 §1.6 | home | config,values | A setting a consumer must see is one read-only `behavior` reading per type (`features`, `sensing`) | `behavior`
T-21-009 | 21 §1.7 | home | values | Recurring fields: `fault` (absent/false = none), `localChange` timestamp, `errorKinds` on the method | `fault`, `localChange`
T-21-010 | 21 §1.8 | home | home | `identify` is bound by lights only; every other type leaves it unbound | `identify`
T-21-011 | 21 index | home | home | Per-type file layout: §1 scope, §2 fields, §3 templates, §4 Matter, §5 moving, §6 open | 

T-21-01-001 | 21-01 §1 | home | home | Four light types, each a superset of the previous: `OnOffLight` ⊂ `DimmableLight` ⊂ `ColorTemperatureLight` ⊂ `ExtendedColorLight` | `OnOffLight`
T-21-01-002 | 21-01 §1.1 | home | home | `onOff` false keeps level/colour; true goes to `onLevel` else last `level`; a `level` SET switches an off light on | `onLevel`
T-21-01-003 | 21-01 §1.1 | home | home,time | `onFor({seconds})` is on now, off later; any later `onOff` SET or `onFor` replaces it; not persistent | `onFor`
T-21-01-004 | 21-01 §1.1 | home | values | `level` is 1–254, no 0; `move` down and `moveToLevel(1)` stop at 1; only `onOff` switches off | `Level`
T-21-01-005 | 21-01 §1.1 | home | time,values | `transitionMs` absent = default fade, `0` = as fast as the source can | `transitionMs`
T-21-01-006 | 21-01 §2 | home | values | `OnOffFields` (`onOff`, `onFor`, `onForRemaining` in s) are shared with `OnOffPlugInUnit`; `LevelFields`, `ColorTempFields`, `ColorFields` stack | `OnOffFields`
T-21-01-007 | 21-01 §2 | home,api | config,values | `behavior` reading: `onLevel`, `startUp`, `startUpLevel`, `startUpColorTemp`, `transitionMs`, `onTransitionMs`, `offTransitionMs`, `moveRate` | `behavior`
T-21-01-008 | 21-01 §2 | home | values | `colorTemp` (Mired 1–65279) and `color` (xy 0–1) are both kept; a SET on one makes `colorMode` follow, other keeps its value | `colorMode`
T-21-01-009 | 21-01 §2 | home | home | `identify` is bound by every light template, no `indicator` role; it blinks once a second for `seconds`, then restores | `identify`
T-21-01-010 | 21-01 §3.1 | home | persist | Light state `{onOff, level, colorTemp, color, colorMode}` is saved via `ctx.state` so "last level" survives restart; timed `onFor` saved as off | `ctx.state`
T-21-01-011 | 21-01 §3.1 | home | lifecycle,config | `startUp` is applied from saved state by relay/AO templates; DALI templates mirror it into the gear (`powerOnLevel`, `systemFailureLevel`), no `toggle` | `startUp`
T-21-01-012 | 21-01 §3.1 | home | home | A source value equal to what the template just wrote is its own echo (no re-derive, no emit); other source changes are emitted | echo
T-21-01-013 | 21-01 §3.1 | home | time,res | Fades the source cannot do run as ramps on `scheduleRepeating` (`'skip'`), cancelled by `stop` or any later write | `scheduleRepeating`
T-21-01-014 | 21-01 §3.2 | home,drv | home | `onoff-from-output`: `onOff` is true when every output is on; SET writes all; `unipi.do` in `pwm` marks stale; `behavior` fixed | `onoff-from-output`
T-21-01-015 | 21-01 §3.3–3.4 | home,drv | config,time,res | DALI templates write `fadeTime`/`fadeRate` to the gear; ramped `moveToLevel` is `instant` writes every 200 ms | `fadeTime`, `instant`
T-21-01-016 | 21-01 §3.5 | home,drv | time,config | `dimmable-from-ao`: 100 ms ramp ticks, `curve` log|linear, AO must be `voltage10` else stale, optional `power` relay sequenced around ramps | `dimmable-from-ao`
T-21-01-017 | 21-01 §3.6 | home | values,config | `tunable-white-2dali` mixes in linear light with `curve`; both gears written together; table in doc gives 175/175, 187/156, 229/229 | `warmMired`
T-21-01-018 | 21-01 §3.7 | home | config | `tunable-rgbw-4dali` requires `primaries`; `level` 254 is the brightest for that colour; out-of-gamut xy goes to nearest edge point | `primaries`
T-21-01-019 | 21-01 §4 | home,api | values | `OnTime` = `onForRemaining × 10`; `OnWithTimedOff` = `onFor(⌈OnTime/10⌉)`; attributes backed by `behavior` are refused for writes by 37 | `OnTime`
T-21-01-020 | 21-01 §5 | home | values,msg | Any SET reports the target at once; `move` reports each step, 37 reports at most once a second | target

T-21-02-001 | 21-02 §1 | home | home | `OnOffPlugInUnit` is for non-light switched loads; not for loads a fast cycle damages | `OnOffPlugInUnit`
T-21-02-002 | 21-02 §1.1, §3 | home | home | `identify` never switches the load; it is bound only through an `indicator` role | `indicator`
T-21-02-003 | 21-02 §3 | home | config | `plug-from-output`: `outputs` `unipi.ro`|`unipi.do` 1–8, `indicator` `unipi.led`|`unipi.do` 0–1; `startUp` default `previous`, no saved state ⇒ off | `plug-from-output`
T-21-02-004 | 21-02 §4 | home,api | home | Matter device type `0x010A` only; a `matter` endpoint of `0x010A` or `0x010F` maps to this type | `0x010A`

T-21-03-001 | 21-03 §1, §2 | home | values | `GenericSwitch` is momentary-only press events; no `SET`, every field is a reading; latching is unsupported | `GenericSwitch`
T-21-03-002 | 21-03 §1.1 | home | values | Event order follows Matter's Switch cluster; a long press is detected only as the first press of a sequence | `longPress`
T-21-03-003 | 21-03 §2 | home | values,msg | `switch` is one value `{position, lastEvent}`; `lastEvent` = `{type, position, count, seq, at}`; identical presses are two values | `lastEvent`, `SwitchEvent`
T-21-03-004 | 21-03 §2 | home,api | values,config | `features` reading `{numberOfPositions, release, longPress, multiPress, multiPressMax?}` is the template's settings; 37 builds FeatureMap from it | `features`
T-21-03-005 | 21-03 §3 | home | config | `switch-from-di`: `input` `unipi.di` 1, `indicator` 0–1; settings `invert`, `longPress`, `longPressMs` 800, `multiPressWindowMs` 400, `multiPressMax` 2 | `switch-from-di`
T-21-03-006 | 21-03 §3 | home,drv | values,time | Edges come from the DI value; missed presses are replayed from `counter` delta (mod 2³²) as short presses; first value after start/unreachable gives no event | `counter`
T-21-03-007 | 21-03 §3 | home,drv | time,res | Timing is the poll's: 100 ms onboard, 200 ms extension; thresholds accurate to one poll; keep timers ≈10× poll | `fast`
T-21-03-008 | 21-03 §3 | home | persist,lifecycle | No state is saved; after restart the switch starts as the input reads, with no event | 
T-21-03-009 | 21-03 §4 | home,api | values | 37 emits Matter events one per `lastEvent` value, never via matter.js press detection; a `seq` gap is not filled | `SwitchBehavior`

T-21-04-001 | 21-04 §1.1 | home | values,home | A stale or invalid source makes the template call `markStale(true)`: device not `reachable`, fields keep last values | `markStale`
T-21-04-002 | 21-04 §1.1 | home | persist,home | Sensors are readings only, human units (°C, %, lx, ppm, µg/m³), no saved state, `identify` unbound on every local sensor | 
T-21-04-003 | 21-04 §2 | home | values | `closed` true = closed; `airQuality` always present with `unknown` until classified; seven levels | `airQuality`
T-21-04-004 | 21-04 §2 | home | values,config | `AirQualitySensor` optional fields (`co2`, `pm25`, `vocIndex`, `temperature`, `humidity`) are bound only when the origin has them | `optionalBound`
T-21-04-005 | 21-04 §3.1 | home,drv | values | A `unipi.di` rising-edge `counter` delta replays a missed pulse as two values (active, then read value) | `counter`
T-21-04-006 | 21-04 §3.3 | home | time,config | `occupancy-from-di` hold timer runs on the `Clock` from `readAt`; `holdTimeS` absent = follow detector | `holdTimeS`
T-21-04-007 | 21-04 §3.6 | home | values | `temperature-from-sensor` = average of fresh probes + `offsetC`; no fresh probe ⇒ stale | `offsetC`
T-21-04-008 | 21-04 §3.9 | home | values,config | `air-quality-from-iaq` level is the worse of CO₂ and VOC levels; ≥1 of `co2`/`voc` required; `vocAccuracy` 0 ⇒ stale | `co2Max`, `vocMax`
T-21-04-009 | 21-04 §3.10 | home,plug | config,home | Bundle `iaq-unipi`: anchor `modbus.typeInfo` (vendor `unipi`), four members found by `ctx.find({prefix, kind})` | `iaq-unipi`, `find`
T-21-04-010 | 21-04 §4 | home,api | values | Matter encodings: temperature `round(×100)`, humidity `round(×100)`, illuminance `10000·log10(lx)+1`; Min/Max measured values null | `MeasuredValue`
T-21-04-011 | 21-04 §4 | home,api | config | Matter-writable attributes (`HoldTime`, light `behavior`) stay template settings via `manage`; open, deferred to M5.6 | `HoldTime`

T-21-05-001 | 21-05 §1 | home | home | `TimerRelay` is a virtual countdown for rules; `state` ∈ idle|elapsing|paused; "running" = elapsing or paused; 37 ignores it | `TimerRelay`
T-21-05-002 | 21-05 §1.1 | home | home,values | Calls `start`, `restart`, `add`, `toggle`, `pause`, `resume`, `cancel` follow one table; a call that does nothing still answers `ok` | `toggle`, `cancel`
T-21-05-003 | 21-05 §1.1 | home | values,time | T = call `ms` or `defaultMs`, always clamped to `maxMs`, never refused | `maxMs`
T-21-05-004 | 21-05 §1.1 | home | values,msg | Only an expiry emits `elapsed` (`seq` +1); `toggle` and `cancel` stop silently, consumers read `state` | `elapsed`
T-21-05-005 | 21-05 §1.1 | home | values | `warning` true when elapsing remaining ≤ `warnBeforeMs`; false on idle or when `restart`/`add` lifts it; `pause` keeps it | `warning`
T-21-05-006 | 21-05 §2 | home | time,res | `remainingMs` is 0 idle, frozen paused, emitted on change and once a second while elapsing; rules never trigger on it | `remainingMs`
T-21-05-007 | 21-05 §3 | home | time | Countdown is a one-shot deadline on the `Clock` (monotonic); downtime does not count | `Clock`
T-21-05-008 | 21-05 §3 | home | persist,res | `persistent` saves `{state, remainingMs, seq}` via `ctx.state` at most every 5 s; not persistent ⇒ `idle` after restart | `persistent`
T-21-05-009 | 21-05 §3 | home | lifecycle,time | A restored timer resumes only after the rule engine took its baselines, so its expiry triggers rules | baselines
T-21-05-010 | 21-05 §3, §5 | home | config,values | A settings change applies from the next call, a running countdown keeps its remaining; `state`/`remainingMs` emit before a call answers | `behavior`

## Coder findings

Tags: [V] stated in doc, [I] inferred, [GAP] doc silent. Evidence is quoted.

C-home-001 | major | 19 §2.4, §3, §5.1 | inconsistent-inside-doc | A `local` source may be `{ url, address }` (§3, §5.1), but the form is built by `selectionToRefs` as arrays of `Values.string` refs, and `home.source` "A source on another PLC (§3) is not listed" [V]. | How a UI offers, and the codec accepts, a source on another PLC; whether `checkRefs` rejects the object; where the `url` list comes from. | Say the form member is `string \| { url, address }` and give the `$refs` call, e.g. `CALL home:$refs { type:'home.source', filter:{kinds:[…]}, url:'wss://boiler/…' }`.

C-home-002 | major | 19 §2.1, §3, §10; 21 §1.8; 21-01 §2; 21-02 §1.1 | inconsistent-inside-doc | `identify` rule is told four ways: 19 §3 "plus `identify` when its `indicator` role has a source"; 19 §10 "bound exactly when the template's `indicator` role has a source"; 21 §1.8 "Bound by lights only"; 21-01 §2 "bound by every light template … no `indicator` role", and 21-02/21-03 bind it through `indicator` [V]. `indicator` is never declared a reserved role key. | Which templates bind `identify`; whether `indicator` is a magic role name; the §10 test fails for every light. | One rule in 19 §3: "`identify` is bound when role key `indicator` has a source, or the template says it identifies through the device (lights)". Fix 21 §1.8 and the §10 test to match.

C-home-003 | major | 19 §6, §3; 21 §1.3 | undefined-error | "A `SET` stores and emits the requested value at once" and also "answers once the device acks it" [V]. Not stated what the stored/emitted value becomes when the answer is `unreachable` or `bad-payload`. Same for local templates ("target set at once", 21 §1.3). | Whether a failed SET leaves the target visible in `level`/`onOff`; whether the old value is re-emitted. | Add: "on a failed SET the previous value is re-emitted" or "nothing is emitted before the ack"; one line plus a test.

C-home-004 | major | 21-05 §3; 20 §5.6; 19 §3 | hidden-dependency | A persistent timer "resumes only once the rule engine has taken its baselines" [V], but `AssemblyContext` has no ready signal, and `assemble()` runs in `configure()` (19 §5.1). | How the template learns the engine is ready; which starts first, device replay or engine subscriptions. | Add `ctx.whenRulesReady(): Promise<void>` to `AssemblyContext`, or state that the engine subscribes before `configure()` replays devices and baselines are taken lazily.

C-home-005 | major | 21-04 §3.9; 19 §8 | undefined-error | `air-quality-from-iaq`: "At least one of `co2` and `voc` must have a source — otherwise `invalid-sources`" [V]. Both roles are `0–1`; roles express only per-role min/max, `AssemblyTemplate` has no validate hook, and 19 §8 defines `invalid-sources` as codec/`has` failures only. | Where the cross-role check lives; how it reaches the form and bundle members (`detail` names the failing member). | Add optional `validate(sources, settings): LocalizedText \| undefined` to `AssemblyTemplate`, run after the codec, answered as `invalid-sources`.

C-home-006 | major | 19 §8 | undefined-default | `updateDevice.patch.groupId?: string` has no `null`, so a device cannot leave a group (compare `updateRoom … zoneId?: string \| null`, 20 §9 `ruleSetId?: string \| null`). `overrides` patch is replace-or-merge unstated; `sources` "merged with the stored values" — a 0–1 role cannot be emptied. | How to ungroup a device; how to clear `overrides.controllable`; how to drop an optional source. | `groupId: string \| null`; say `overrides` and `sources` replace per key, `null` removes the key.

C-home-007 | major | 19 §7, §2.1 | unbounded | `exposed` defaults true and import is automatic: "every device that is `exposed` there, of any origin"; "two PLCs importing each other's imports … the admin's to avoid" [V]. A↔B remotes import each other's imports in rounds, each adding a layer (`device.remote.B.home.device.remote.A…`), no depth or loop guard [I]. | Whether to add a guard; the doc makes a default setup a growth loop. | Rule: import skips devices whose `origin` is `remote` (one hop only), or skips tails already containing the importer's own remote id.

C-home-008 | major | 20 §7 | ambiguous-term | "An update that changes `actions` or `options` needs consent again; one that only renames or disables it does not" [V]. `triggers`, `limit`, `ruleSetId` and re-enabling (`enabled:true`) are neither. Changing a trigger changes when a `proof` method runs. | Whether an `l1` user may change triggers, limit or re-enable a rule that an `l2` user consented to. | "Any patch except `name`, `ruleSetId` and `enabled:false` needs `l2` again."

C-home-009 | major | 20 §5.1 | ambiguous-term | "One run at a time per rule", "rules of one RuleSet share one queue", "A queue holds up to 16 triggers" [V]. Is 16 per rule or per set? Is a rule with no set alone, or in one global queue? | Queue scope and size; the test "17th queued trigger drops the oldest" fits either. | "A rule without `ruleSetId` is its own set. The queue (16) belongs to the set."

C-home-010 | major | 19 §8 | undefined-error | No error kind for: `attachRemote` with a node id the remote lacks, remote link down, `node`/`under` of the wrong type; `detachRemote` on a non-attached id; `addRemote` with a bad `url`; `unpair` when a reachable node refuses `decommission()`. Listed kinds are only `unknown-*`, `duplicate-*`, `read-only`, `in-use`, `zone-cycle`, `pairing-failed`. | Which `domain-error` kind each case answers. | Add `link-down`, `unknown-remote-node`, `invalid-attach`, `decommission-failed` (or map to existing ones in one table).

C-home-011 | major | 19 §8, §6; 05 §7.2 | undefined-default | `commission` (on-network discovery plus PASE/CASE, tens of seconds) has no stated deadline, progress or cancel; `createDevice`/`createBundle` call `product()` on sources with no bound either. | Method deadline vs matter.js timeouts; what a half-finished pairing leaves behind (a fabric on the device, no record here). | State a deadline (e.g. 120 s) and use call progress (05 §7.2); on `deadline-exceeded` remove the fabric and write no record.

C-home-012 | major | 19 §9, §8; 30 §5 | undefined-type | Zone `id` is "chosen by the admin, site-wide" and grants embed it (`zone:<id>`), but 30 uses an undefined `ZoneId`; no charset, length, case, reserved characters. | What `createZone` accepts; whether `:` or `/` or spaces break grant parsing. | `^[a-z0-9][a-z0-9-]{0,31}$`, stated in 19 §9 and used by 30.

C-home-013 | minor | 19 §9, §8 | undefined-default | `createLevel/Room/Group` return an `id` but who generates it is not stated (only zones are admin-chosen; rules use `crypto.randomUUID()`, bundles a counter). For attached nodes: `attachRemote.id` is "the node's id on the remote", `detachRemote.id` "the local id" — are they equal for rooms/groups? Is the local id stable after restart? | Id scheme; whether `Mirror.id` ≠ local id. | "Room/Level/Group ids are `crypto.randomUUID()`; a mirrored node gets its own local id, `mirror.id` keeps the remote's; stored."

C-home-014 | major | 19 §8, §9; 30 §5 | ambiguous-term | Zone methods are `administer` ("a zone is an access boundary") [V], but `createRoom`/`updateRoom { zoneId }`, `updateGroup { roomId }` and `updateDevice { groupId }` are plain `manage` and change which zone a room or device is in. | Whether a `manage` caller may move a room or device across an access boundary; which marks the coder writes. | Say which of these need `administer` (e.g. any `zoneId`/`roomId`/`groupId` change); flagged for s-authz.

C-home-015 | major | 19 §3, §8 | undefined-error | Nothing forbids two `local` devices, or two roles, using the same writable source (one relay, one DALI gear). Echo logic ("a source value equal to what the template just wrote is its own echo", 21-01 §3.1) and `onOff`/`level` derivation break for both devices. | Whether a source may be shared; read-only sharing (a DI for a switch and a sensor) vs writable. | "A source a template writes may belong to one device only: `invalid-sources` (`in-use`)"; reads may be shared.

C-home-016 | major | 21-01 §1.1, §3.1, §3.3–3.4 | inconsistent-inside-doc | "A timed on is not persistent: after a restart the light comes up as if it had been off" [V]. A DALI template "doesn't [apply `startUp`] — the gear kept its state" [V]: the gear stays on, the `Clock` timer is lost, the light stays on forever. §3.3/§3.4 never mention `onFor` or who counts `onForRemaining`. | What a DALI light does with `onFor`, and after restart during one. | Per template: "`onFor` on a DALI light is a `Clock` timer; on start a template reading an on gear with no saved timer leaves it as is", or implement `onFor` in the gear; state which.

C-home-017 | minor | 21-01 §1.1, §3.1; 21-02 §3 | undefined-default | "on at `onLevel` when set, else at the last `level`" — no value on a new device (no saved state). Also `startUp: previous`/`on` with no state (21-02 says "No saved state ⇒ off"; lights do not), initial `colorTemp`, `color`, `colorMode`. | Initial `level`, `colorTemp`, `color`; `previous` with no state. | "Initial: `level` 254, `colorTemp` mid of `colorTempRange`, `startUp` with no state ⇒ off" for all.

C-home-018 | minor | 21 §1.4; 21-03 §3; 21-05 §3 | undefined-default | `seq` of `GenericSwitch` and non-persistent `TimerRelay` restarts after a daemon restart, while "a gap in `seq` means a subscription coalesced events away" [V]. A consumer sees `seq` go backwards (or equal). | How consumers tell a restart from a coalesce; where `seq` starts. | "`seq` is per daemon run; a decrease is a restart, not a gap."

C-home-019 | minor | 20 §1 vs §2.1 | inconsistent-inside-doc | §1 example calls `hall timer restart({ ms: 120000 })`; §2.1: "The delay is the timer's own `defaultMs`: one timer, one delay, whichever rules start it" and the kind passes no `ms`. | Whether a rule may pass `ms`. | Change the example to `restart()` with `defaultMs: 120000`.

C-home-020 | minor | 20 §2.1 | ambiguous-term | "if any light is on, all go off" — counts lights that are `reachable:false` or have no `onOff` yet? `dimmer-on-longpress`/`one-button-window-cover`: direction "points to the end farther from the current `level` or `position.current`" with several lights/covers or an unknown `current`. | Which device decides; unreachable/unknown handling. | "Reachable devices only; direction taken from the first device in slot order."

C-home-021 | minor | 20 §5.2, §4 | hidden-dependency | A `Promise` cannot be cancelled: after the 100 ms deadline the function keeps running while the next run starts ("one run at a time"). Its late assignments to `ctx.state` or `set` calls are "inert" only for handles. "07 §6" gives no 100 ms constant; it is 20's own. | Whether late `ctx.state` writes are ignored; whether the next run waits for the old promise. | "A run past the deadline is detached: its `ctx.state` assignments are ignored."

C-home-022 | major | 20 §4, §6; 21-03 §2; 21-05 §2; 07 §4.1 | undefined-type | `RuleEvent.at: Date`, `RuleRecord.consent.at: Date`, `lastRunAt: Date`, `SwitchEvent.at`, `elapsed.at` need a wall-clock time; 07 §4.1 `Clock.now()` is monotonic only and basics/02 §4.2 bans `Date.now()` outside logging. `Date` is not JSON, yet records are stored in KV. | Where a wall timestamp comes from and how it is encoded in KV. | Name the sanctioned wall source (e.g. `ctx.clock.wall(): Timestamp`) and say records store `Values.timestamp()`.

C-home-023 | major | 19 §5.1, §8, §2.1; 20 §5.1 | unbounded | No limit for: devices, rules, remotes, imported devices, hierarchy nodes, labels, tags, name length ("No length limits here", 19 §2.1). `configure()` replays all; `listDevices()`/`listRules()` answer everything in one response with `settings`. | Soft caps, response paging. | Set caps (e.g. name ≤ 64, ≤ 16 labels, ≤ 500 devices, ≤ 200 rules) and state `listDevices` has no paging.

C-home-024 | minor | 19 §5.1 | ordering | "a number from one counter … kept in KV, never reused" — order of counter write vs record write unstated. A crash after the record and before the counter reuses the number. | Which is written first, or one `batch`. | "Counter and record go in one KV `batch`."

C-home-025 | minor | 19 §5.2 | undefined-default | `reachable` "emits only when the result flips": initial value and whether the first computation emits are not stated; rules take the first value as baseline. | `reachable` before the first `watchDevice` answer. | "Starts `false`; the first computed value is always emitted."

C-home-026 | major | 20 §5.6 | undefined-default | "The first value a subscription delivers is the baseline, never a trigger" [V]. Not said for: a device re-bound by `updateDevice`; a `remote` device after link reconnect (`getAll`); a device whose source was down at start (first value arrives later); a `missing` device returning. A swallowed first `switch` value loses a real press. | When a baseline is retaken and when a first value is a real change. | "Baseline once per rule start per device; a re-bind or reconnect delivers a change unless the value and `seq` equal the last seen."

C-home-027 | minor | 21-03 §3 | inconsistent-inside-doc | "first value after start … sets `position`, remembers `counter`; no event". If the button is held at start, its release gives `shortRelease`/`longRelease` with no `initialPress`, against "Events and their order are Matter's" (§1.1). | Whether the release after start is emitted. | "A release with no seen press is `position` 0 only, no event."

C-home-028 | minor | 21-01 §3; 21-03 §3; 21-04 §3; 21-05 §3 | undefined-default | Template settings list defaults but mostly no ranges: `longPressMs`, `multiPressWindowMs`, `multiPressMax` (feature `min 2`, `uint8`), `fadeTime`, `minVolts`/`maxVolts`, `warnBeforeMs`, `defaultMs` vs `maxMs`, `in.min == in.max` (division by zero in `light-from-ai`), `offsetC`. | Valid ranges and cross-checks that answer `invalid-settings`. | One range table per template (`Values.uint16({min,max})`) and "`warnBeforeMs < defaultMs ≤ maxMs`", "`in.max > in.min`".

C-home-029 | minor | 21-05 §1.1 | undefined-default | `warning` "turns true when … remaining reaches `warnBeforeMs`" — a call whose T ≤ `warnBeforeMs` starts inside the window; `add`/`restart` when paused. | Whether `warning` is true at once. | "T ≤ `warnBeforeMs` ⇒ `warning` true when `elapsing` starts."

C-home-030 | minor | 21-05 §1.1, §5; 20 §2.1 | ordering | At expiry the emit order of `state`→`idle`, `remainingMs`→0, `warning`→false, `elapsed` is not stated. `on-and-set-delay-off` with `toggle` reads the timer snapshot `state` to decide, so order decides the branch. | Order of the four emits and of expiry vs a call in the same tick. | "At expiry: `state`, `remainingMs`, `warning`, then `elapsed`."

C-home-031 | minor | 21-01 §3.1, §3.4 | ambiguous-term | "A source value equal to what the template just wrote is its own echo". Equal after DALI arc rounding, AO volts floats, `instant` ramp writes every 200 ms (several in flight)? "Just" has no window. | How echo is matched; a foreign change that equals an in-flight ramp value. | "Keep the list of unacknowledged writes; an update that equals one is an echo; drop the list on the next poll."

C-home-032 | minor | 19 §4; 21-04 §3.10; 01 §6 | ambiguous-term | `find({ prefix: Address, … })` with `'EXT:7.'` is not an `Address`, and a tail prefix scan breaks "nothing outside that driver parses [the tail]" (01 §6). Is it a string prefix (`EXT:7.` vs `EXT:70.`)? | Prefix semantics and type. | Type `{ driverId, tailPrefix }`; state that the match is on a `.`-terminated segment.

C-home-033 | minor | 19 §6, §8 | undefined-error | `commission` args `pairingCode` is a Matter setup passcode but not annotated `sensitive` (06 §4), so it may reach logs/introspection; `commission` of an already paired node, and `unpair` when the device refuses, have no error kind. | Whether `pairingCode` is `sensitive`; duplicate pairing. | Mark `pairingCode` `sensitive`; add `already-paired`.

C-home-034 | minor | 19 §9 | undefined-default | `hierarchyRev` is a `uint32` "+1 on every change" — start value after a restart (0 again?) and whether persisted; the KV layout for records, counter, template state, hierarchy (one key or one per node) is not given. | `hierarchyRev` initial value; KV key names. | "`hierarchyRev` restarts at a random value per run"; list the key prefixes in one table.

C-home-035 | major | 20 §9, §7; 29 §5 | undefined-type | 20 §9 types `by?: Actor` but 29 §5 says only a member declared `Values.actor()` is overwritten ("always overwrites"). A coder who writes a plain struct lets a client send `level:'l2'`. | Declared schema of `by`. | "`by: Values.actor()` on `createRule` and `updateRule`" in 20 §9.

C-home-036 | minor | 20 §9 | undefined-default | Access marks of rule methods only "Same conventions as 19 §8": is `createRule` `manage` and `listRules` `view`? A rule method with consent could arguably be `administer`. | Marks per method. | List: `listRuleKinds`/`listRules`/`listRuleSets` `view`, others `manage`.

C-home-037 | minor | 19 §7 | undefined-type | Version range "`{ min, max }`, fixed in code" — format of `kapsleVersion` (semver?), inclusive bounds, what is `min`/`max` at M3. | How versions compare. | "semver, inclusive both ends; compare major.minor only".

C-home-038 | minor | 19 §3 | undefined-error | `product?()` "read once, when the device is created": deadline, behaviour on throw or source down, and whether `createDevice` fails. | Failure handling. | "2 s deadline; any failure ⇒ `undefined`, never fails `createDevice`."

C-home-039 | major | 20 §2.1, §5.4; 21-03 §1.1 | undefined-default | Every change of `switch` runs the function (`fields:['switch']`), including events the rule ignores. A double press makes six events (`initialPress`, `shortRelease`, `initialPress`, `multiPressOngoing`, `shortRelease`, `multiPressComplete`); two quick double presses exceed the default `{ runs: 10, perMs: 1000 }`, so a needed `multiPressComplete` can be dropped and the rule `throttled` [I]. | Whether the default limit fits buttons; whether ignored events count. | Count only runs that wrote something, or default `{ runs: 30, perMs: 1000 }` for button kinds.

C-home-040 | minor | 19 §3, §5.1; 21-01 §3.4 | undefined-default | When does a template write its settings to the source (`fadeTime`, `fadeRate` to the gear, `powerOnLevel`): at create, every `assemble()` (each `configure()` and re-bind), or on source return? Repeated writes wear gear memory. | Write moment and change-only rule. | "Written at create, at settings change, and when the source returns; only if the gear value differs."

C-home-041 | minor | 19 §3, §10; 21-01 §3.1; 21-05 §3 | not-testable | `save` is "written at most every 5 s" but whether per template, per device or global, and loss window after a crash: `startUp: previous` may restore state up to 5 s old; a persistent `TimerRelay` writes every 5 s while `elapsing`. | Debounce scope and crash loss. | "Per device; a crash loses ≤ 5 s; `previous` uses the last saved value." (cost goes to r-storage)

C-home-042 | minor | 19 §8, §5.1 | missing-example | `removeBundle { devices: 'remove' }` for a `missing` member, and `removeDevice` of a bundle member whose template state exists: removal order across KV `batch`; `createBundle` counter allocation for N tails in one batch. | Atomicity of remove. | "Record, template state and bundle entry removed in one `batch`."
