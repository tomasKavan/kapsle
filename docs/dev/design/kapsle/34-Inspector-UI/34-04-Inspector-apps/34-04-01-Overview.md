# 34-04-01 — Overview

## 1. Scope

The built-in, `fixed` app the Inspector opens on (`/ui/` → `/ui/apps/overview`). It answers one question first — *is anything wrong now?* — then *what is this PLC?* (J1, J5). It shows state; it raises no notifications of its own.

Wireframe: [`34-04-01-Overview.html`](34-04-01-Overview.html).

## 2. Sources

| Source | Read | For |
|---|---|---|
| `main:config` | SUBSCRIBE | mode, revision, left-out entries, issues (03 §2.3) |
| `main:instances` | SUBSCRIBE | each instance's state, `since`, `lastError` |
| `main:packages` | SUBSCRIBE | package status, `pending`, `locked` |
| `$links`, each driver's `$health` | SUBSCRIBE | down, degraded (33 §4, 05) |
| `<system>:load` | SUBSCRIBE | CPU, RAM, storage (17 §4) |
| `<system>:info`, `<system>:network` | GET once, SUBSCRIBE | host facts, `bootTime`, address (17 §3, §5) |
| `<system>:log` | CALL every 10 s while visible | Recent problems (§5) — needs `manage` (17 §7) |

`<system>` is the relayed driver of type `system`; without one, the tiles and This PLC are left out and the rest stays.

## 3. Header line

```
plc-hall
Unipi Patron M207 · kapsle 1.0.0 · booted 12 d ago · config rev 14
```

Hostname, hardware model, kapsle version, time since `bootTime`, the config revision. The title in the header bar is "Overview".

## 4. Needs attention

Computed from §2's state — not a copy of the notification center — so it is the same after a reload and lists only what is wrong *now*. Errors first, then warnings, then information; newest first within each.

| Condition | Tone | Entry | Opens |
|---|---|---|---|
| a driver `failed` or `stopped`, or down in `$links` | error | "acme-hp is down" · `lastError` · since | the driver |
| a driver's `$health` degraded | warning | "dali1 is degraded" · its health detail | the driver |
| an api `failed` | error | "ws is down" · `lastError` | its Config entry |
| a left-out entry with an issue | error | "irrigation is left out" · its first issue | its Config entry |
| a left-out entry without one: a hand edit not loaded yet (03 §2.3) | info | "irrigation is not loaded yet" · "loads with the next apply or reload" | its Config entry |
| an active entry with an issue: a rejected hand edit (03 §2.3) | error | "The change of dali1 is not loaded" · its first issue | its Config entry |
| a config issue outside any entry | warning | the issue's message | Config |
| a package not `active` (04 §7) | error | "@acme/x is incompatible" · `detail` | Plugins |
| `packages.pending` | info | "2 package changes wait for a restart" · what | Plugins |
| a storage mount ≥ 90 % (≥ 95 % error) | warning | "/ is 92 % full" | — |
| RAM ≥ 90 % | warning | "RAM is 93 % used" | — |

With nothing to show, the card is one line: "Nothing needs attention" in `success`.

## 5. Tiles and cards

**Tiles**

| Tile | Shows |
|---|---|
| Drivers | running of all — the Drivers app's rows (34-04-02 §3.1) · "1 degraded · 1 down · 1 missing" |
| CPU load | `load1` · "1 / 5 / 15 min: …" |
| RAM | % used, meter · used of total |
| Storage | the fullest mount: % used, meter · mount, used of total |

A meter turns `warning` at 90 % and `error` at 95 %.

**Cards**

| Card | Shows |
|---|---|
| Drivers | problems first, then by id; at most 5; "All N" opens the Drivers app |
| Recent problems | `log { source: 'kapsle', limit: 5, minLevel: 'warn' }` (34-04-03 §8), with "Logs" to open the Logs app; absent without `manage` |
| This PLC | hostname, address (the first non-loopback IPv4), model and serial, OS, kapsle version, booted |
| Configuration | mode and revision, instance counts and left-out, static entries (read-only), plugins locked or not; "Open" goes to Config |

## 6. Phone

Needs attention first, the tiles two by two, then the cards in the order above.

## 7. Testing

Tier 1 (basics/03), logic only — no DOM — against fixture readings:

- Each condition of §4 gives its entry, tone and target; none gives the success line; entries order by tone, then time.
- A meter at 89, 90 and 95 % renders neutral, `warning`, `error`.
- Without a `system` driver the tiles and This PLC are absent and Needs attention still works.
- Recent problems is absent without `manage`, and asks for at most 5 lines of `warn` or above.
