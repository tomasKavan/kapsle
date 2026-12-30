# 34-02-02 — Visuals and components

## 1. Scope

How the Inspector looks, and which component to use for what. The values live in the kit — `34-01-Design-system/src/tokens.mjs` and `components.css`; this file holds the rules and their reasons. The real SPA takes the same tokens into Nuxt UI's theme (`--ui-*`), so a plugin built on them (34-02-03 §6.3) matches without knowing the values.

Wireframe: [`34-02-02-Visuals-and-components.html`](34-02-02-Visuals-and-components.html) — the foundations, then every component, in both themes.

## 2. Type

The system font stack, no web font: nothing is fetched (basics/02 §8), and the platform's font is the one a user reads best on their device.

| Size · weight | Use |
|---|---|
| 18 · 600 | page title (`h1`) |
| 15 · 600 | section and card title (`h2`) |
| 14 · 400 | body, form controls, list rows — the default |
| 13 · 400 | dense tables, small buttons, alert text |
| 12 · 400 | meta: hints, time, origin, table headers |
| 11 · 600, uppercase | menu group labels only |
| 12.5 mono | addresses, values with units, code, log lines |

- **Numbers use tabular figures** everywhere values are compared — tables, stat tiles, logs — so a changing value does not shift the line.
- **An address or a value is mono; a label is not.** `ext1:1.ao.1` and `6.20 V` are mono, "Valve V3 actuator" is not.
- No other sizes. A plugin that needs emphasis uses weight or colour, not a new size.

## 3. Colour

### 3.1. Neutrals

| Token | Use |
|---|---|
| `bg` | cards, header, sidebar, overlays |
| `bg-muted` | the page behind the cards; a row's hover |
| `bg-elevated` | inset areas: code, pills, a selected nav item |
| `bg-accented` | tracks (switch off, slider, meter) |
| `border` · `border-accented` | dividers · control outlines |
| `text` | everything that must be read |
| `text-muted` | secondary text that still carries information: meta, labels, time |
| `text-dimmed` | placeholders, disabled controls, decoration — **never information** (it is below AA, §3.4) |

### 3.2. Tones

| Tone | Means | Example |
|---|---|---|
| `primary` | the action that moves forward; live | Apply, Save; a live dot |
| `success` | works as it should | `running` |
| `warning` | works, but needs a look; may be out of date | `degraded`, `stale` |
| `error` | does not work; destroys; invalid | `down`, Remove, a field's error |
| `info` | pending, in progress, for your information | `staged`, a progress notification |
| `neutral` | a fact, no judgement | `static`, `disabled` |

- **Colour is never the only signal.** A badge has a word, an alert an icon and a title, a field's error a message. A colour-blind user reads the same.
- `primary` and `success` share the green. They are told apart by shape: a filled button is an action, a soft badge is a state.
- A tone appears in three strengths: **solid** (a button, a dot), **soft** (a badge, an alert's background — the tone at 9–14 % on `bg`; a badge's text is pulled 20 % toward `text` to stay readable on its tint), **text** (a field's error, a log level).

### 3.3. Charts

Six categorical series, `chart-1` … `chart-6`, each with a dark-theme variant, used in that order.

- **No green or red in a series** — they mean `success` and `error`. A threshold or an alarm line may use a tone.
- More than six series is a different chart: group, filter or a table.
- Overview has no charts in v1; the palette is for plugin apps.

### 3.4. Contrast

WCAG AA: text 4.5 : 1, graphics and control outlines 3 : 1. Measured on the tokens:

| Pair | Light | Dark |
|---|---|---|
| `text` on `bg` | 17.7 | 17.0 |
| `text-muted` on `bg` · on `bg-elevated` | 5.6 · 5.1 | 6.9 · 5.8 |
| `primary`, `success`, `warning` as text on `bg` | 5.0 | 10.2 – 10.6 |
| `error` · `info` as text on `bg` | 5.7 · 5.2 | 6.4 · 7.0 |
| a soft badge's text on its tint (text 20 % toward `text`) | ≥ 5.5 | ≥ 6.4 |
| `text-inverted` on a `primary` button | 5.0 | 10.2 |
| `text-dimmed` on `bg` | 2.6 — not for information | 3.7 |
| chart series on `bg` | ≥ 3.2 | ≥ 6.5 |

A token change keeps every pair above its limit.

## 4. Spacing, shape, elevation

- **A 4 px grid:** gaps of 4, 8, 12, 16, 20. Content padding 20 on a desktop, 12 on a phone.
- **Radius** by size: 5 badge · 6 control · 8 card · 10 overlay · 14 a sheet's top.
- **1 px borders** separate. **Shadows only on what floats** — overlays, toasts, the action bar. A card has a border and no shadow.

## 5. Icons

- One bundled stroke set (Lucide-like, 24-grid, 2 px), shipped as CSS masks: nothing fetched. The names are the kit's (`src/icons.mjs`); the SPA uses the same names.
- **Sizes:** 14 in small buttons and meta, 16 by default, 20 in the phone bar.
- **An icon labels, it does not replace a word** — except a well-known action in a toolbar (close, more, search, copy), which then has a tooltip.
- A plugin's own icons are its own SVG files (34-02-03 §6.4).

## 6. Dark mode

- The same tokens, swapped; no component has its own dark rules.
- **Auto** follows `prefers-color-scheme`; light and dark are chosen in the gear menu (34-02-01 §9).
- Every screen is checked in both themes.

## 7. Density

One density in v1: compact. Controls 32 px, small 28, extra small 24; table rows 36, dense 30. A phone keeps the same sizes; touch targets of the bottom bar and sheet rows are at least 44 px.

## 8. Status words

One vocabulary, the same word for the same state everywhere — Overview, Drivers, Config, a plugin:

| Word | Tone | Means |
|---|---|---|
| running | success | up and doing its job |
| degraded | warning | up, but a part does not work |
| down | error | not running, or its link is down |
| unreachable | error | a device or address it cannot reach |
| stale | warning | a value older than it should be |
| missing | error | named, but its type or plugin is not there (19 §5.2) |
| disabled | neutral | turned off on purpose |
| staged | info | a change waiting for apply, reload or restart |

A plugin with a state not in the list shows it as a `neutral` badge in its own words.

## 9. Components

The SPA uses Nuxt UI's component; the kit draws an approximation of it.

### 9.1. Actions

| Component | Nuxt UI | Use | Not for |
|---|---|---|---|
| button, solid | `UButton` | the one action that moves forward — at most one per view or per overlay | two equal choices |
| button, outline | `UButton variant="outline"` | secondary actions: Cancel, Validate | the main action |
| button, ghost | `UButton variant="ghost"` | toolbars, the header, icon buttons | an action that must be seen |
| button, danger | `UButton color="error"` | what destroys or stops: Remove, Stop | a confirm's OK when nothing is destroyed |
| button group | `UFieldGroup` | a choice of a few exclusive actions on one target (Off · On · Toggle) | settings — use pills or a select |

- Sizes: 32 default, 28 in headers, toolbars and slideover footers, 24 inside table rows and notifications.
- **A disabled button says why**: a gating marker (§9.2) or a tooltip. A button that waits for its answer shows a spinner and its verb in -ing ("Applying…").

### 9.2. Status

| Component | Nuxt UI | Use |
|---|---|---|
| badge | `UBadge variant="soft"` | a status word (§8) or a short fact (`static`, `driver-kit`) |
| badge, outline | `UBadge variant="outline"` | a type or a kind, not a state |
| dot | `UChip` | liveness next to a value or an item: live, stale, unreachable, never read |
| gating marker | custom | why a control is limited: needs `manage`, needs a PIN, mutates, read-only (09 §3.2) |
| alert | `UAlert` | something about *this content*, inside it: a static entry, a left-out entry |

An alert is part of the content; a banner is about the view (34-02-01 §7); a notification is about the session (34-02-01 §8).

### 9.3. Forms

| Component | Nuxt UI | Use |
|---|---|---|
| form field | `UFormField` | every input: label, hint, error — never an input without a label |
| input | `UInput` | text, numbers (with the schema's unit as a suffix) |
| select | `USelect`, `USelectMenu` with search past ~10 options | a closed set, a ref (06 §4) |
| switch | `USwitch` | **acts at once**: a relay, a setting applied now |
| checkbox | `UCheckbox` | a choice that a Save sends |
| slider | `USlider` | a bounded number where the position matters more than the digit — always with the number next to it |
| textarea | `UTextarea` | free text, JSON |

- **Switch or checkbox is a safety rule**, not a style: the user must see from the control whether it acts now (34 §6).
- Errors appear under the field, in `error`, after the first try to submit or when the server answers with an `Issue` (06 §5).
- Forms from a schema (the generic config form, 34 §4.1) use only these.

### 9.4. Data

| Component | Nuxt UI | Use |
|---|---|---|
| table | `UTable` | lists with columns to compare; groups as header rows; on a phone, cards or the compact list |
| endpoint row | `UTable` + custom cells | a driver-kit field: address, shape, value, control (34-03-01) |
| value cell | custom | a live value in mono with its unit; **stale** struck through in `text-muted`; **unknown** as "—" |
| key-value | custom (`dl`) | the facts of one object |
| list | custom | items to open: a dot, a title, a line of meta, a chevron |
| log viewer | custom | log lines: time, level, source, message in mono |
| code | custom | JSON and messages, read-only, with a copy button |

- **A value that changes flashes once**, briefly; never blinks.
- "Value 0" and "no value yet" look different: `0` versus "—" (09).

### 9.5. Containers and navigation

| Component | Nuxt UI | Use |
|---|---|---|
| card | `UCard` | a group of content with a title; the page's building block |
| stat tile | custom in `UCard` | one number with its label and one line of context |
| empty state | `UEmpty` | a list with nothing in it: what it would hold, and the action that fills it |
| tabs | `UTabs` | sections of one object, each with its own URL (34-02-01 §4.3) |
| pills | `UTabs variant="pill"` | a filter or a mode inside one view (All · Changed) |
| breadcrumbs | `UBreadcrumb` | the header's crumbs only |

### 9.6. Overlays and feedback

| Component | Nuxt UI | Use |
|---|---|---|
| slideover | `USlideover` | a detail or a longer form beside a list (34-02-01 §6) |
| modal | `UModal` | confirm, proof, a short form; a bottom sheet on a phone (`UDrawer`) |
| menu popover | `UDropdownMenu`, `UPopover` | the gear menu, "⋯", the user menu |
| toast | `UToast` | a `flash` notification only — raised through `notify`, never directly |
| notification item | custom | an entry of the center (34-02-01 §8) |
| action bar | custom | changes staged on this view |
| banner | custom | host and page banners (34-02-01 §7) |

### 9.7. Loading

- **Skeleton rows** (`USkeleton`) on a first load, in the shape of what comes — never a page-wide spinner.
- **A spinner** only in a button that waits for its answer, or in a notification with `progress: 'spinner'`.
- A refresh of data already shown keeps the old values on screen until the new ones arrive.

## 10. Testing

- **Contrast:** a script checks every pair of §3.4 against its limit whenever `tokens.mjs` changes.
- **Kit page:** reviewed in light and dark, at desktop and phone width, before a component is added to the SPA.
- **SPA,** tier 1 (basics/03): a status word renders in its tone (§8); a disabled button carries its reason; a stale value renders struck through and an unknown one as "—".
