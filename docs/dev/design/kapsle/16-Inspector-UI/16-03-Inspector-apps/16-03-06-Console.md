# 16-03-06 — Console

## 1. Scope

The built-in, `fixed` app for sending raw WS messages — GET, SET, CALL, SUBSCRIBE — to any address the session sees, and reading what comes back. For a driver developer and an installer who needs the exact message, not a control. J7.

It speaks only the WS API (15). It is not a shell on the PLC (M5 or later), and it reaches nothing the session may not reach: the same relay, the same marks, the same refusals as any client.

Wireframes: [Console](16-03-06-Console.html), [confirm](16-03-06-Console-confirm.html).

## 2. URLs

```
/ui/apps/console?address=ONB:2.unipi.ro.04&method=GET
/ui/apps/console?address=ext1:1.unipi.ao.01.ramp&method=CALL&payload={"to":8,"ms":4000}
```

`address`, `method` and `payload` only fill the composer. **A link never sends**, even for a GET — the user presses Send. "Open in Console" from Drivers (16-03-02 §3.3), a device (16-02-00 §5) and Config (16-03-04 §4.2) use these.

## 3. Access

The app needs `manage` on the node. Below it, the menu item stays and the page says "You need manage on this node to use the Console." What each send may do is then decided as for every client: acl and the access marks (16 §6), never by Console.

## 4. The composer

| Control | Holds |
|---|---|
| Address | `<driver>:<tail>`, or an api address (`$links`, `$ext.…`, 15 §4) |
| Method | GET · SET · CALL · SUBSCRIBE |
| Payload | JSON; disabled for GET and SUBSCRIBE |
| Options | JSON, hidden until "+ Options": `since`, `returnFields` (05a §3.5a) |
| Timeout | ms, default `limits.defaultTimeoutMs`, at most `maxTimeoutMs` (15 §2) |
| Send | one click; Enter in the address or timeout field never sends |

- **Completion.** The address field offers the relayed drivers (`$links`), then, after `driver:`, the tails of that driver's introspection (05a §4), and the reserved tails — `$introspect`, `$health`, `$refs`, `$subscriptions` (03 §3). A tail the introspection does not list can be typed anyway.
- **Known field.** When the address matches a field or method of an introspection, a line under Payload shows its shape: the schema, unit, limits, `effect` and the access it needs (05a §3.1b). A template payload is offered for a `CALL`: its arguments with their defaults.
- **Checking is advisory** (03a §5.1): `checkValue` marks a payload that does not fit the schema and says why, but Send stays enabled. Console is raw on purpose — a driver's `bad-payload` answer is part of what a developer looks for. Invalid JSON is the one thing that blocks Send.
- **`SUBSCRIBE`** adds a subscription (§6) and sends nothing to the transcript but its response and the events.
- **No file upload** in v1; a payload may name a `{ "$upload": ref }` typed by hand (15 §9).

### 4.1. What Send needs

| Case | Result |
|---|---|
| the session has no access for this address and method | Send disabled, with what it needs (`can`, 16-01-05 §5) |
| `effect: 'mutates'`, or SET or CALL on an address no introspection lists | the host's confirm: address, payload and effect (16 §6) |
| the field or method has `proof` | the auth extension's proof, before the send |
| anything else | sent at once |

A confirm is the host's, as everywhere (16-01-01 §6). A GET or SUBSCRIBE never confirms.

## 5. The transcript

Every message of the session's Console use, in order, newest at the bottom:

```
14:31:09.440  →  SET ONB:2.unipi.ro.04          #5   payload: true
14:31:09.452  ←  ok                              #5 · 12 ms   body: true
14:31:21.015  ←  domain-error · blocked          #6 · 8 ms    switch locked out
14:31:05.902  ◇  ONB:2.unipi.di.01               seq 1207 · true
```

| Mark | Is |
|---|---|
| `→` | a request the user sent, with its client `id` |
| `←` | its response — `ok` or the error — with the round-trip time |
| `◇` | an event of a subscription: `seq` and value; "api read" when it has no `seq` (15 §6.2) |

- **Errors** show `kind`, `domainErrorKind` and `detail` as received. An `internal-error` shows only its `ref` — the detail never leaves the daemon (13 §8).
- **A line opens** in place with the whole payload or body, pretty-printed in the code style (16-01-02 §9.4). **Raw wire** shows each message as the JSON frame (15 §3) instead of the summary.
- **A request line** has "Load into composer", which fills address, method, payload and options again.
- **Filter** on address or text, and pills All · Requests · Events · Errors. **Pause** stops adding lines; messages still arrive and are held, up to the limit, and added when it is off. **Clear** empties the transcript, not the subscriptions.
- **Export** saves the loaded lines, as filtered, as NDJSON of the raw frames.
- **Limit:** 500 lines, the oldest dropped; in memory only, gone when the app is left.
- **A `CALL` that runs longer than 1 s** shows its progress under its request: Console reads `$getCallProgress.<id>` (03 §6.4) and updates the line; it ends with the response.

## 6. Subscriptions

A panel (below the composer on a phone) lists what Console has subscribed: the address, the number of events, the time of the last one, and **Stop** (`UNSUBSCRIBE`). Leaving the app stops them all.

- **Events are the session's view.** Under load an event may replace a waiting one (15 §6.3), and a `seq` may jump without a loss. The panel says so once.
- **A driver down** in `$links` marks its subscriptions "frozen"; when it is back the fresh read arrives as an "api read" line (15 §6.2).
- Subscriptions count toward `maxSubscriptions` (15 §2); `too-many-subscriptions` is shown like any error.

## 7. Recent

The last 50 sent requests, newest first, each loading into the composer on click. Kept in the browser's `localStorage`, never on the server: a payload may hold a secret. **Clear** empties them. Requests refused before they were sent are not kept.

## 8. Phone

The composer, then the transcript, with Subscriptions and Recent as bottom sheets from a bar button. Method is a segmented control; Payload is full width. The confirm is a bottom sheet. Raw wire, Filter and Export are in the filter sheet and "⋯".

## 9. Testing

Tier 1 (basics/03), against a fake WS client and fixture introspections:

- **Link:** `address`, `method` and `payload` fill the composer; nothing is sent; an unknown method is ignored.
- **Composer:** completion follows `$links` and the introspection; a known method shows its arguments, `effect` and access; an invalid payload is marked but Send works; invalid JSON blocks Send; GET and SUBSCRIBE disable Payload.
- **Send:** a `mutates` method, and a SET on an unlisted address, ask for confirm; a field with `proof` calls the extension; no access disables Send with its reason; Enter in a field does not send.
- **Transcript:** a request, its response with latency, events with and without `seq`, and an `internal-error` with only its `ref` render as §5; Raw wire shows the frames; Pause holds lines and Clear empties them; 500 lines are kept; Export writes NDJSON.
- **Progress:** a `CALL` over 1 s updates its line from `$getCallProgress`.
- **Subscriptions:** Stop sends `UNSUBSCRIBE`; leaving the app stops all; a driver down marks its subscriptions frozen.
- **Recent:** 50 kept in `localStorage`, none on the server; Clear removes them.
- **Access:** below `manage` the app shows the notice and sends nothing.

## 10. Open

None.
