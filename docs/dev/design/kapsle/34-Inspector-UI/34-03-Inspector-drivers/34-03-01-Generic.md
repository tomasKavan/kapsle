# 34-03-01 — Generic driver view

## 1. Scope

The built-in `inspector-driver` `generic`, with `for: '*'` (34 §4.1, 34-02-03 §3): what the Drivers app shows for a driver-kit driver that has no Inspector view of its own. Everything comes from the driver's introspection (09 §4) and the `main` driver's readings (03 §2.3); it knows no kind. A driver plugin may embed its endpoint table (§9).

Wireframes: [driver](34-03-01-Generic.html), [device](34-03-01-Generic-device.html).

## 2. URLs

Under the Drivers app (34-02-01 §4.3):

```
/ui/apps/drivers/<driverId>                         → endpoints
/ui/apps/drivers/<driverId>/endpoints?q=ro&show=problems
/ui/apps/drivers/<driverId>/endpoints/<tail>        the device, in a slideover over the list
/ui/apps/drivers/<driverId>/info
/ui/apps/drivers/<driverId>/introspection
/ui/apps/drivers/<driverId>/logs
```

Tabs are path segments of their own, so a tail named `info` (17 §2) never collides with a tab.

## 3. Header

- **Title** the driver id; **badge** its status word (34-02-02 §8) from `$links` and the driver's `$health` (05).
- **Meta line:** `driverTypeName`, package and version, origin (`static` · `dynamic`), links — from the `main` driver's `instances` and `plugins` (03 §2.3).
- **Page actions:** Configure (its entry in Config) · "⋯": Restart (`main:restart`, confirmed), Copy id, Open in Console.
- **Driver down:** a page banner "values frozen since 10:58" (34-02-01 §7); the Drivers app also raises a sticky notification.

## 4. Tabs

| Tab | Shows |
|---|---|
| Endpoints | §5 — the default |
| Info | the driver plugin's `meta` (label, description, `helpMd`, docs link), package, origin, links, health, generation |
| Introspection | the raw `$introspect` payload with its generation, and the changes seen since the tab opened |
| Logs | the Logs app's view, filtered to this driver |

## 5. Endpoints

### 5.1. Grouping

From the driver's groups (09 §3.8):

```
section    a level-1 group                       Unit 2 · xS51
group row  a level-2 group inside it              Relay outputs
row        a device                               2.unipi.ro.01  RO2.1
```

- Sections and group rows follow `order`, then the label. Devices outside any group come after the groups; devices in a section but outside its level-2 groups come after those groups.
- **`driver`** — the management methods — is always the last section.
- **A group with one device** is a plain row, without a header: ten 1-Wire chips stay ten rows.
- **A driver without groups** is grouped by kind.
- A section shows its device count, and a status badge when its devices' reads answer `unreachable` or are stale.

### 5.2. A row

| Column | Holds |
|---|---|
| Device | the tail (mono), its `label`, and "+N fields" when the device has more than `@` |
| Kind | the device's kind |
| Value | `@`'s value with its unit; for a device without `@`, its readable fields in one line |
| Control | `@`'s control (§6), or Set… / Call… when it needs more than one input |

A click on the row, outside its control, opens the device (§7).

### 5.3. Toolbar

- **Filter** on tail, label and group label; a matching row keeps its section and group headers. `/` focuses it.
- **All · Changed · Problems** — changed since the view opened; stale, unreachable or failing.
- **Live** indicator and **Pause**: Pause stops repainting values; the subscriptions stay, and Resume shows the newest.

### 5.4. Live values

- **Only what is on screen is subscribed** (34 §3): the rows in view, and the open device's fields.
- A value that changes flashes once. **Stale** is struck through in `text-muted`; **unknown** is "—"; an **unreachable** read shows the badge in the control's place and disables the control.
- **Introspection changes** (09 §6) update the table in place: a new device appears in its group, a removed one is taken out — an open slideover on it says "removed" and keeps its last values.

## 6. Controls

Picked from the field's shape and schema (09 §4); the same rules for the row and the device:

| Shape · schema | Control |
|---|---|
| reading | the value only |
| channel · bool | switch — acts at once (34-02-02 §9.3) |
| channel · enum, union tag | select — sets at once |
| channel · number | input with the unit and Set; a slider beside it when the schema has `min` and `max` |
| channel · struct, union, anything else | Set… — a form from the schema: a modal up to 5 fields, else a slideover level |
| method · `effect: 'none'` | Call, or Call… with arguments; the result in a toast, or in the device |
| method · `effect: 'mutates'` | Call… — confirm with the address and the arguments (34 §6) |
| field with `proof` | the auth extension's `proof` before the request (34 §4.4) |
| above the session's grant | disabled, with the gating marker (34-02-02 §9.2) |

- No arming: every control is ready when the view opens. What protects plant equipment is that every write is explicit, a mutating call is confirmed and the grant decides (34 §6).
- **The echo replaces the shown value** (09 §3.1). A failed write shows a toast with the error's kind and restores the last known value.

## 7. Device

A slideover beside the list (34-02-01 §6); on a phone a full page with a back arrow.

- **Header:** the tail (mono), label, group path ("Unit 1 › Analog outputs"), kind; Copy address, Open in Console.
- **Fields:** every field of the kind — shape, value, control (§6); an `optional()` field the device left unbound (09 §4) is listed as unbound.
- **Field details** for the selected field: type, unit, range, access marks and whether this session can, `helpMd`.
- **Seen since opened:** GETs, SETs and events of this device since the slideover opened — in this browser only, the last 50; the PLC keeps no history.
- **Last event:** the last event as it came, with a copy button.

## 8. Phone

- Sections become cards; a row becomes two lines — tail and value on the left, the control on the right (34-02-02 §9.4).
- The toolbar keeps the filter and the pills; Pause folds into "⋯".
- The device is a full page; a Set… form is a bottom sheet up to 5 fields, else a full page.

## 9. Embedding

A driver plugin may show the generic table inside its own view — as a tab "All endpoints" — with `ui-sdk`'s component:

```ts
import { GenericEndpoints } from '@kapsle/ui-sdk';
// <GenericEndpoints :host="host" :groups="['bus.0']" />   — DriverHost (34-02-03 §5); optional filter by group or kind
```

## 10. Testing

Tier 1 (basics/03), logic only — no DOM — with fixture introspections:

- **Grouping:** sections and rows in `order`, then label; a one-device group renders as a row; a driver without groups is grouped by kind; `driver` is last.
- **Controls:** each shape and schema of §6 gives its control; a field above the grant is disabled with its marker; a mutating method asks for confirmation before any request; a channel's `SET` is sent without one.
- **Live:** a stale read renders struck through, an unknown one as "—".
- **URLs:** a tail named `info` opens a device, not the Info tab.

**Tier 2/3 (E2E)** — rendering, routing and DOM behaviour in a browser:

- **Live:** only rows in view are subscribed; a removed device leaves an open slideover marked removed.
- **URLs:** a deep link to `…/endpoints/<tail>` opens the slideover over the list.
