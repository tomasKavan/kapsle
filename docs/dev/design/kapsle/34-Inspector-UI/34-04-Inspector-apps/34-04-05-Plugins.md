# 34-04-05 — Plugins

## 1. Scope

The built-in, `fixed` app that manages the plugin packages through the `main` driver (03 §2.5): what is installed, what a package contributes, install, update, remove, enable, disable, roll back, and the restart that activates it all. J2, J6.

Not here: what a package's plugins do — their own docs; how generations and activation work — 04 §9; entries that use a plugin — Config (34-04-04).

Wireframes: [packages](34-04-05-Plugins.html), [a package](34-04-05-Plugins-package.html), [install](34-04-05-Plugins-install.html), [restart](34-04-05-Plugins-restart.html).

## 2. URLs

```
/ui/apps/plugins                          the list: ?q=wm3f&show=problems|staged
/ui/apps/plugins/<package>                a package, in a slideover — /ui/apps/plugins/@acme/kapsle-wm3f
/ui/apps/plugins/install                  the install slideover (§5)
```

Overview's Needs attention (34-04-01 §3) opens the list with `show=problems` or `show=staged`.

## 3. The list

One row per package of `main:packages` (03 §2.3), from all three roots (04 §9.1).

| Column | Holds |
|---|---|
| Package | the name; under it the package's `detail` — why it is not active — or the first plugin's `detail`, or a note |
| Version | the installed one; `→ next` when an install or update is staged |
| Source | `builtin` · `system` · `user` |
| Status | see below |
| Plugins | the number of plugins it contributes |
| Used by | the number of config entries that use one of its plugins (§4) |

| Package | Shown as |
|---|---|
| `active` | `active`, success; with a `load-failed` plugin also a warning badge "N load-failed" |
| `disabled` | `disabled` (34-02-02 §8) |
| `invalid` · `conflict` · `incompatible` | the status in its own word, error; the `detail` names the cause |
| with `pending` | `staged` (info) instead — what is staged is in the row's note: "update — active after restart", "removed", "disabled" |

- **Order:** problems first (not active, `load-failed`), then staged, then by name.
- **Pills:** All · Problems · Staged; filter on name and on plugin id.
- **Page actions:** Install package; "⋯": Roll back packages (§7), Check all plugins (§6.3). Disabled when locked (§8) or below `administer`.
- **The action bar** (34-02-01 §6) shows while `packages.pending`: "N changes staged · active after restart · Discard · Restart…". Staging is the server's (04 §9.2); no draft, so a second tab sees the same bar.

## 4. A package

A slideover (34-02-01 §6):

| Part | Holds |
|---|---|
| header | name, version, source, the status badge; the staged change, if any |
| actions | Check for update · Check plugins · Enable / Disable · Remove — only what its source allows (§4.1) |
| facts | source; `requires` — each with met or not; the kinds it defines |
| Plugins | grouped by kind, a group collapsed past 5; each plugin: id, `meta.label` once described, status (`unresolved`, `ok`, `load-failed`, `unknown-kind`), `detail` |
| Used by | the config entries (`usedBy`) as links to their Config entry |
| notice | when the package contributes a plugin of a kind kept outside config (§4.2) |

### 4.1. What a source allows

| Source | Update | Remove | Enable / Disable |
|---|---|---|---|
| `builtin` | — | — | — — the facts only |
| `system` | — | — | yes |
| `user` | yes | yes | yes |
| `user`, a copy of a built-in or system package (`conflict`, 04 §7) | — | yes | — |

Every write is disabled when locked (§8), below `administer`, or while another staging runs (`busy`). A disabled control says why (34-02-02 §9.1).

### 4.2. Used by, and what it does not see

`usedBy` (03 §2.3) lists config entries whose `type` or nested plugin (04 §8) is in the package. Remove and Disable ask first; the confirm names those entries and says each is left out after the restart (02 §7) — a static one refuses the action (`in-use`). It does the same for every package whose `requires` (03 §2.3) names this one, directly or through another: it turns `incompatible` (04 §7), and its entries are left out too.

Some plugins are named by data outside config — home templates, bundles and rules sit in the Home driver's KV. The kind says so (`keptOutside`, 04 §3); a package with such a plugin shows a notice in its slideover and in the Remove and Disable confirms: devices made from them turn `missing` and return when the package is back (19 §5.3). No count is shown.

## 5. Install

A page action opens the install slideover, in two steps.

```
1  Source   ( npm | file )
           npm   name · version range, default latest              → Inspect
           file  a .tgz — upload over `$upload` and `/upload` (33 §9), up to `upload.maxBytes`   → Inspect
2  Report   inspectPackage → PackageReport                         → Install and stage
```

- **Inspect** stages nothing. The report shows what 03 §2.5's `PackageReport` holds: resolved version, publisher, sha512 `integrity`, `requires` met or not, status after the restart, the plugins it adds, `changes` — every package the restart adds, changes or removes, dependencies too — and `usedBy` when it is an update.
- **A package that would not be `active`** shows its status and `detail` in an error alert, and Install is not offered; nothing can be staged (03 §2.5 `not-active`). When the status is `disabled`, the alert offers **Enable** (`enablePackage`, with `proof`), then inspects again: an update of a disabled package needs it, and so does a package that was removed while disabled.
- **An update is an install** of the same name: Install stages the new version as `next`.
- **Install and stage** is `installPackage` — `administer` with `proof` (34 §4.4). The same source is sent again; for a file, the same `$upload` ref, so the bytes inspected are the bytes installed. Answers:

| Answer | Shown |
|---|---|
| a report | the slideover closes; the list shows `staged`; a `flash` "Staged — active after restart" |
| `not-active` | the report's status and `detail` |
| `in-use` | "A plugin the static config uses would be lost", in an alert; nothing is staged |
| `bad-source` (Inspect too) | "Not a valid package name or version", at the npm fields |
| `npm-failed` | npm's own message, in an alert |
| `busy` | "Another change is being staged" — try again |
| `plugins-locked` | cannot happen: Install is not offered when locked |

- **No registry search** in v1: a name and a range are typed. The registry is `main.plugins.registry` (04 §9.3).
- **Check for update** on a `user` package inspects `{ npm: { name } }` with no version and compares `version` with the installed one: "Up to date" or the report of step 2. A package installed from a file has no update check.

## 6. After a change

### 6.1. Restart

`Restart…` opens a confirm (34 §6) listing the staged changes — Install, Update, Remove, Enable, Disable, one line each from `packages.list[].pending` and `next` — and saying every driver and api stops and starts again and this connection drops. OK is `restartDaemon` with `proof`. The host's reconnect banner follows (03 §7); the Plugins app comes back on its own list.

### 6.2. Discard and roll back

- **Discard** (`discardStaged`) removes `next`. The action bar goes, unless an enable or a disable is pending: those are in `plugins.json` (04 §9.2), and only the opposite action takes them back.
- **Roll back packages** (`rollbackPackages`) stages the previous generation as `next`; it is offered only when `packages.hasPrevious`. It answers with what the restart would change, `changes` and `usedBy` (03 §2.5); a confirm shows them and offers the restart, as the action bar does. `in-use`: the previous generation lacks a plugin a static entry uses; nothing is staged.

### 6.3. Did it work

A restart does not resolve any plugin — `resolve` is lazy (04 §6.2). So statuses read `unresolved` until something used them.

- **Check plugins** (a package) and **Check all plugins** (the page) call `describe` for each plugin, four at a time; each status turns `ok` or `load-failed` with its `detail`. The Drivers and Config apps do the same for what they show.
- **J6 in order:** update → restart → Overview shows `acme-hp` as down or `missing` → Plugins: **Check plugins** names the failing plugin → **Roll back packages** → Restart.
- **The browser side:** an `inspector-*` plugin whose module fails in the SPA falls back to the built-in with a notice (34-02-03 §11); it does not change the package's status here. The same holds for one that is not used because another has its target.

## 7. Locked and provisioned

With `packages.locked` (04 §9.5) every write is disabled and the list says why in an alert: "Packages are set by the static config; changes go through `kapsle plugins sync`". The `declared` set is shown as a note in the package's facts — "declared 1.4.2". The issue `plugins-drift` of `main:config`, which names the packages that differ, is a warning alert at the top of the list. The readings, Check plugins and Restart still work.

## 8. Access

| Needs | For |
|---|---|
| `view` | the list and a package (the `packages` reading, 03 §2.3) |
| `administer` | `inspectPackage`, every write, `restartDaemon` — and `proof` on the writes (03 §2.5) |

Below `administer` the app is readable and every write control is disabled, with the reason.

## 9. Phone

The compact list (34-02-02 §9.4): name and note left, status right, version and source on a second line. A package and the install flow are full pages; the restart confirm is a bottom sheet; the action bar sits above the bottom bar.

## 10. Testing

Tier 1 (basics/03), logic only — no DOM — against a `FakeKapsleClient` (33 §13.1) answering `main`'s methods and fixture packages:

- **List:** status words per §3; a staged update shows `1.4.0 → 1.4.2`; problems sort first; `show=problems` and `show=staged` filter.
- **Package:** controls follow §4.1; `usedBy` entries link to Config; the notice appears for a package with a `keptOutside` plugin and for none other.
- **Install:** a non-`active` report offers no Install; a `disabled` one offers Enable, which inspects again; `not-active`, `in-use`, `bad-source`, `npm-failed` and `busy` each show their message; the upload ref is the same in Inspect and Install; a `.tgz` above `upload.maxBytes` is refused before upload.
- **Confirms:** Remove and Disable name the config entries, and the packages whose `requires` names this one, with theirs; a static one is refused with `in-use`; Restart lists every staged change and goes through proof.
- **After:** Check plugins sets `ok` and `load-failed` from fixture `describe`; Roll back packages is hidden without `hasPrevious`; Discard removes the bar, but not while an enable or a disable is pending.
- **Locked:** every write is disabled with its reason; drift shows its alert; Check plugins and Restart work.
- **Access:** below `administer` the writes are disabled; the list stays.

**Tier 2/3 (E2E)** — rendering, routing and DOM behaviour in a browser:

- **Install:** a report renders every field.

## 11. Open

None.
