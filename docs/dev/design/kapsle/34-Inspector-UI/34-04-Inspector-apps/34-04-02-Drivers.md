# 34-04-02 — Drivers

## 1. Scope

The built-in, `fixed` app that lists every driver and hosts the driver views: the generic one (34-03-01) and every `inspector-driver` plugin (34 §4.1). It also runs the driver plugins' `background` hooks and gives each its `DriverHost` (34-02-03 §5).

Wireframe: [`34-04-02-Drivers.html`](34-04-02-Drivers.html).

## 2. URLs

```
/ui/apps/drivers                      the list
/ui/apps/drivers?q=dali&show=problems
/ui/apps/drivers/<driverId>/…         a driver's view — 34-03-01 §2, or the plugin's routes
```

## 3. The list

### 3.1. Rows

Every driver instance in `main:instances` (03 §2.3), plus every left-out driver entry in `main:config`, so the list shows everything configured — not only what this api relays.

| Row | Opens |
|---|---|
| a relayed driver | its driver view |
| `main` | Config — "shown as Config" |
| a driver this api does not relay (`kv`, 29 §6; a driver outside driver-kit, 33 §5) | nothing — greyed, "not relayed by this api" |
| a left-out entry | its Config entry |

### 3.2. Status

| Status (34-02-02 §8) | When |
|---|---|
| running | state `running`, up in `$links`, `$health` not degraded |
| degraded | `$health` degraded |
| down | state `failed`, `stopped` or `not-started`, or down in `$links` |
| missing | a left-out entry with an issue |
| staged | a left-out entry without one: a hand edit not loaded yet (03 §2.3) |

### 3.3. Columns

| Column | Holds |
|---|---|
| Driver | the id; under it the `lastError` with its time, the left-out entry's first issue, or a note ("not relayed by this api", "loads with the next apply or reload") |
| Status | the status word, and the count of the driver's open notifications (§5) |
| Type | the instance's type (the driver plugin's id) and its package with version, "built-in", or "not installed" |
| View | the plugin's label, `generic`, `Config` for `main`, "—" when it cannot be opened |
| Devices | the number of devices in its introspection; "—" when not relayed or down |
| Origin | `static`, `dynamic` or `builtin` |
| ⋯ | Open · Configure (its Config entry; not for a driver without one: a built-in, or one a hand edit removed that still runs) · Restart (`main:restart`, confirmed; not for `main`) · Logs (the Logs app filtered to it) · Open in Console |

- **Order:** problems first — missing, down, degraded — then by id.
- **Filter** on id, type and package; **All · Problems**.
- **Add driver** — a page action — opens Config's add flow.

## 4. Driver views

- **Which view:** the `inspector-driver` whose `for` is the driver's `driverTypeName`; else the one with `*`, the generic view (34-03-01, 34-02-03 §3). A plugin that fails to load falls back to the generic view, with a notice (34 §4.1).
- **Routes:** the Drivers app adds the plugin's routes under `/ui/apps/drivers/<driverId>/` when its driver is first opened (34-02-03 §9).
- **Background:** at startup, for each relayed driver whose plugin has `background`, the Drivers app imports it and runs it with that driver's `DriverHost` — once per driver; cleanup when the driver leaves `$links` or its type changes.
- **Host:** the Drivers app wraps its own `AppHost` for each driver: notifications get the driver id as `origin` and a `to` into its view, data a prefix of its own (34-02-03 §5, §10).

## 5. Notifications

The Drivers app raises, per driver:

| When | Notification | Ends |
|---|---|---|
| a driver goes down | sticky, error — "acme-hp is down" · `lastError` | cancelled when it is running again |
| a driver turns degraded | sticky, warning — "dali1 is degraded" · health detail | cancelled when it is not |

A driver plugin's own notifications come on top (§4). The Drivers item's menu count and each row's count are the open ones of that driver (34-02-01 §4.1). A left-out entry raises nothing here — that is the Config app's.

## 6. Phone

The compact list (34-02-02 §9.4): id and its note on the left, the status and its count on the right; type and package on a second line; View, Devices, Origin and ⋯ in the driver's own view.

## 7. Testing

Tier 1 (basics/03), logic only — no DOM — against fixture `main` readings and introspections:

- Rows: `main`, `kv` and a left-out entry appear; `kv` cannot be opened; a left-out entry opens its Config entry.
- Status: each condition of §3.2 gives its word; problems sort first.
- Views: a driver gets the plugin of its type, and the one with `*` only when there is none; `background` runs once per driver of a type and is cleaned up when the driver leaves `$links`.
- Notifications: down and degraded raise one sticky each, cancelled on recovery; counts follow on the menu item and the row.
- Restart is offered for every driver but `main`, and asks for confirmation.

**Tier 2/3 (E2E)** — rendering, routing and DOM behaviour in a browser:

- Views: a driver type with a plugin opens it; its failure falls back to the generic view with a notice.
