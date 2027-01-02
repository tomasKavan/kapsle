# 30 — Auth and ACL

## 1. Scope

Who the caller is, how sure we are of it, and what they may do — for every api on `ws-kit` (33, 35). One driver, `driver-auth`, and two WS extensions, `auth` and `acl`.

It assumes 29 §5 (the gate, `actor`), 09 §3.2 (access marks), 19 §9 (zones) and 33 (the extension contract). Not here: an api with its own auth model keeps it — the Matter bridge's fabrics (37), a plugin's own scheme (29 §5). The shell app's side is 31; this file states what it must do (§7, §14).

## 2. Terms

| Term | Means |
|---|---|
| **Site** | the nodes that share one identity provider; one node with a local IdP is a site of one |
| **Node** | one kapsle; its `nodeId` is unique in the site (§3.2) |
| **IdP** | the authoritative directory: users, groups, grants, nodes, clients. A **site IdP** is external — authentik first; a **local IdP** is `driver-auth` itself |
| **Replica** | `driver-auth` on a node with a site IdP: a synced, read-only copy of the directory plus its own sessions |
| **Principal** | who a session acts for: `user:<id>`, `node:<nodeId>` (another PLC), `client:<id>` (a kiosk, a script), `recovery` (§7.7) |
| **App** | a web page or program from elsewhere that acts for a user, with a login on the node (§7.6) |
| **Shell** | the mobile app hosting the web apps (31); holds the site's IdP session and the phone's keys |
| **Session** | a node's own login of one principal on that node; never valid on another node |

## 3. Components

```
            site IdP (authentik) ── users, groups, grants, nodes, clients, PIN hashes
               ▲ OIDC login          ▲ sync (poll 5 min, webhook = hint)
  shell ───────┘                     │
    │ node tokens, proofs            │
    ▼                                │
  node ── ws-kit api (WS API, Home API)
            ext auth  ── /auth/* HTTP routes, hello, sessions ──┐ private link (33)
            ext acl   ── per-request check, filtering ──────────┤
                                                                ▼
                                                           driver-auth ── directory copy, sessions,
                                                                          keys, PIN hashes, node key
```

### 3.1. `driver-auth`

- **One driver, two directory sources** (`mode`): `local` — it is the IdP, edited in the Inspector; `site` — a replica of the site IdP.
- **Storage:** its own SQLite file, mode 0600 — it owns its data (01 §7); not the KV driver.
- **Reached by the extensions over their private link** (33). An api that lists `auth` in `drivers:` relays only what is not marked `inClients: 'forbidden'` (09 §3.2) — the management below.

```ts
// @kapsle/driver-auth — kinds auth.*; `inClients: 'forbidden'` = never relayed to clients (09 §3.2)
const UserId   = Values.string({ pattern: '^[a-z0-9._-]{1,32}$' });
const GroupId  = Values.string({ pattern: '^[a-z0-9:._-]{1,64}$' });
const Password = Values.string({ pattern: '^.{10,128}$', sensitive: true });
const CHANGE   = { access: { call: 'administer', proof: true } };   // changes of who may do what

const AuthDriver = device('auth.Driver', {
  // the extensions' own — inClients: 'forbidden'
  openSession:  method('mutates', Session, OpenArgs, { access: { inClients: 'forbidden' } }),     // §7
  refresh:      method('mutates', Session, RefreshArgs, { access: { inClients: 'forbidden' } }),
  check:        method('none', SessionState, Values.struct({ sid: Values.string() }), { access: { inClients: 'forbidden' } }),
  challenge:    method('mutates', Challenge, ChallengeArgs, { access: { inClients: 'forbidden' } }),   // §8.2
  verifyProof:  method('mutates', ProofResult, ProofArgs, { access: { inClients: 'forbidden' } }),
  setOwnPassword: method('mutates', Values.void, OwnPasswordArgs, { access: { inClients: 'forbidden' } }),   // §3.5
  addKey:       method('mutates', KeyInfo, KeyArgs, { access: { inClients: 'forbidden' } }),     // passkey or phone key
  removeKey:    method('mutates', Values.void, KeyRef, { access: { inClients: 'forbidden' } }),
  grantsOf:     method('none', GrantList, Values.struct({ principal: Values.string() }), { access: { inClients: 'forbidden' } }),
  changes:      reading(DirectoryRev, { subscribe: true, access: { inClients: 'forbidden' } }),   // grants, sessions, disabled flags
  // management — relayed by the WS API to the Inspector
  directory:    reading(DirectoryView, { subscribe: true, access: { read: 'administer' } }),   // users, groups, nodes, clients
  issues:       reading(IssueList, { subscribe: true, access: { read: 'administer' } }),       // §4.3
  sync:         reading(SyncState, { subscribe: true, access: { read: 'administer' } }),       // last run, IdP reachable
  sessions:     reading(SessionList, { subscribe: true, access: { read: 'administer' } }),
  revoke:       method('mutates', Values.void, Values.struct({ sid: Values.string() }), { access: { call: 'administer' } }),
  syncNow:      method('mutates', Values.void, undefined, { access: { call: 'administer' } }),
  // changes of who may do what
  disable:      method('mutates', Values.void, Values.struct({ principal: Values.string(), disabled: Values.bool() }), CHANGE),
  putUser:      method('mutates', Values.void, Values.struct({ id: UserId, name: Values.string(), groups: Values.array(GroupId) }), CHANGE),   // local
  removeUser:   method('mutates', Values.void, Values.struct({ id: UserId }), CHANGE),                                                        // local
  setPassword:  method('mutates', Values.void, Values.struct({ user: UserId, password: Password }), CHANGE),                                  // local
  setPin:       method('mutates', Values.void, PinArgs, CHANGE),                                                                              // local
  putGroup:     method('mutates', Values.void, Values.struct({ id: GroupId, parents: Values.array(GroupId), grants: Values.array(GrantV) }), CHANGE),   // local
  removeGroup:  method('mutates', Values.void, Values.struct({ id: GroupId }), CHANGE),                                                       // local
  putClient:    method('mutates', Values.void, Values.struct({ id: Values.string(), groups: Values.array(GroupId) }), CHANGE),                 // local
  enrolClient:  method('mutates', Enrolment, ClientArgs, CHANGE),   // §10
  createToken:  method('mutates', NewToken, Values.struct({ client: Values.string(), label: Values.string(), expires: Values.timestamp() }), CHANGE),   // §10.1
  revokeToken:  method('mutates', Values.void, Values.struct({ id: Values.string() }), { access: { call: 'administer' } }),
  putApp:       method('mutates', Values.void, App, CHANGE),        // §7.6
  removeApp:    method('mutates', Values.void, Values.struct({ id: Values.string() }), CHANGE),
  removeClient: method('mutates', Values.void, Values.struct({ id: Values.string() }), CHANGE),                                               // local
  pairPeer:     method('mutates', Values.void, PeerArgs, CHANGE),   // §11, local
});
```

`put*` creates or replaces the whole record. A password is never logged and never read back.

| `domain-error` | When |
|---|---|
| `site-managed` | a method marked `local` in `site` mode: the site IdP is the only source (§4) |
| `last-admin` | the change would leave no active user with a password and `administer` on `site` or this node |
| `in-use` | `removeGroup` of a group that has members or child groups |
| `cycle` | `putGroup` would make a group its own parent |
| `unknown-principal`, `unknown-group` | |

A new local directory holds one group, `admin`: `administer` on `site`.

```ts
// what the screens show (34-04-07)
interface DirectoryView {
  readonly users:   readonly { id: string; name: string; groups: readonly string[]; disabled: boolean;
                               hasPassword: boolean; hasPin: boolean; passkeys: number }[];
  readonly groups:  readonly { id: string; parents: readonly string[]; grants: readonly Grant[] }[];
  readonly nodes:   readonly { id: string }[];
  readonly clients: readonly { id: string; groups: readonly string[]; disabled: boolean; enrolled: boolean;
                               tokens: readonly { id: string; label: string; created: Date; expires: Date; lastUsed?: Date }[] }[];
  readonly apps:    readonly { id: string; name: string; redirectUris: readonly string[]; privilege: 'view' | 'operate' | 'manage' }[];
}
type SessionList = readonly { sid: string; principal: string; kind: 'browser' | 'shell' | 'local' | 'app' | 'token' | 'recovery'; app?: string;
                              created: Date; lastSeen: Date; ip?: string; agent?: string }[];
```

### 3.2. Config

```ts
const AuthConfig = Values.struct({
  nodeId: Values.string({ pattern: '^[a-z0-9-]{1,32}$', label: 'Node id' }),      // unique in the site
  mode:   Values.string({ enumValues: ['local', 'site'], default: 'local' }),
  site:   Values.optional(Values.struct({                                          // mode 'site'
    issuer:   Values.string({ format: 'url', label: 'IdP issuer' }),               // OIDC discovery
    clientId: Values.string({ default: 'kapsle' }),                                  // the site's one kapsle app
    apiToken: Values.string({ sensitive: true }),                                  // the node's service account, for sync (03 §4)
    syncS:    Values.uint32({ unit: 's', default: 300 }),
  })),
  file:   Values.string({ default: 'auth.sqlite' }),                               // a relative path is taken from `ctx.stateDir`, as in 10 §6
});
```

### 3.3. The extensions

| Extension | Hooks (33) | Does |
|---|---|---|
| `auth` | `onConnection`, `httpRoutes`, `onClose`, `apiAddresses`, `onApiRequest` | the hello and in-band renewal (§9.1); `/auth/*` on the api's own listener, so the cookie and the OIDC redirect share `publicUrl` (§12); leaves `session.state.auth` = principal, grants, level, sid; serves the user's own account (§3.5) |
| `acl` | `beforeRequest`, `afterIntrospect`, `onPush` | the check (§5.3) and proof (§8.2); fills `actor` (29 §5) |

`auth` has `role: 'auth'` and `needsPublicUrl` (33 §7.1). `acl` has no role and comes after it: with `public` in its place there is no `session.state.auth`, and `acl` refuses every connection with 4401.

The Home API fixes both (35); the WS API lists them in config (33). Both take `{ idp: <driver-auth id> }` and declare it as a private link.

### 3.4. Setting it up

The first WS API (made by `/setup`, 03 §6.3) has the `public` extension (33 §7.1): **everything is open until auth is set up**, and the Inspector shows a banner saying so (34-02-01 §7). Without `acl` no access mark and no `proof` is enforced.

The auth package ships one Inspector app, **Access** (34-04-07), that sets up and then manages auth. Setup is three writes, in this order:

```
1  main:apply        drivers.auth = { type: 'auth', nodeId }; the ws api relays it (added to its `drivers` if not '*')
2  auth:putUser      { id, name, groups: ['admin'] }
   auth:setPassword  { user: id, password }
3  main:apply        apis.ws.extensions = [auth, acl, …, inspector]     `public` is taken out
                     apis.ws.publicUrl, when not set                    → the login page (§7.3)
```

Step 3 runs only after step 2 succeeded. The app refuses to configure anything while the browser is on plain `http` (the page's `location.protocol`, or a request without TLS that no `trustedProxies` entry vouches for), except `http://localhost`. It links to the ws api in the Config app, where the admin chooses how the node is reached (34-04-04 §4.4): a generated certificate, files, or a proxy (33 §10.1).

### 3.5. Own account

A signed-in user manages their own account on the `auth` extension's addresses. They are `self` (33 §7): no grant is needed, and each serves only the session's own user — any other principal is refused.

| Address | Methods | |
|---|---|---|
| `$ext.auth.me` | GET, SUBSCRIBE | `{ user, name, roles, level, mode, hasPin, keys: KeyInfo[] }` |
| `$ext.auth.password` | CALL `{ old, new }` | `local` mode; ends the user's other sessions |
| `$ext.auth.passkey-options` | CALL | WebAuthn creation options |
| `$ext.auth.passkey-add` | CALL `{ label, credential }` | only within 5 min of a login, else `login-again` |
| `$ext.auth.passkey-remove` | CALL `{ keyId }` | |
| `$ext.auth.sessions` | GET, SUBSCRIBE | the user's own sessions |
| `$ext.auth.revoke` | CALL `{ sid }` | one of them; this one = log out |

A PIN is set by an admin only (§4.2).

## 4. Directory

### 4.1. Principals and roles

| Principal | In a site IdP | In a local IdP |
|---|---|---|
| `user:<id>` | a user | a user record in `driver-auth` |
| `node:<nodeId>` | a service account, attribute `kapsle.nodeKey`, optionally `kapsle.delegate: true` (§11.4) | a peer record, made by `pairPeer` |
| `client:<id>` | a service account, attribute `kapsle.clientKeys` (§10) | a client record, made by `enrolClient` |

- **A role is a group** with a grants attribute; a principal holds the roles of its groups and their parents. RBAC only — no rule on device values.
- **Fixed roles**, no parameters: one per flat (`tenant:flat3`); what roles share goes to a parent (`resident`).
- **Inheritance is the replica's:** it walks group parents itself, never relying on the IdP's attribute merge.
- **A guest** is a user with a PIN and narrow grants, disabled after the visit.

```jsonc
// group "resident"
{ "kapsle": { "v": 1, "grants": [{ "privilege": "operate", "scope": "zone:common" }] } }
// group "tenant:flat3", parent "resident"
{ "kapsle": { "v": 1, "grants": [{ "privilege": "manage", "scope": "zone:flat3" }] } }
// group "peer:garden" ∋ node:garden
{ "kapsle": { "v": 1, "grants": [{ "privilege": "operate", "scope": "device:house/ONB:2.unipi.ro.04" }] } }
```

### 4.2. PINs

- **A PIN identifies its user** — no name is typed. 6 digits or more, set by an admin, unique in the site (the admin's to keep so, for now — §16).
- **Site IdP:** two user attributes under `kapsle`. `kapsle.pin` — the clear PIN, for 2N Access Commander's LDAP account, which drives the 2N directory (23). `kapsle.pinHash` — Argon2id, written by an IdP expression policy when the PIN is set; the only form any node syncs.
- **Hiding the clear PIN (authentik 2026.11 or later).** Viewing a user in authentik returns all its attributes, so the site admin adds, once:
  - the flag `rbac_custom_permissions`;
  - a custom permission `custom_kapsle_read_pin` on users, which the node's account does not get — and the account is no superuser, as superusers bypass checks;
  - two permission checks with `hidden_fields`, for who lacks that permission: on `core/users` (`list`, `retrieve`, `update`, `partial_update`) `attributes.kapsle.pin`; on `core/groups` (the same four) `users_obj.attributes.kapsle.pin`.

  A check may not hold at once after it is added; the admin verifies with the node's `apiToken` before entering PINs.
- **Local IdP:** `setPin` stores the hash only.

### 4.3. Sync and checks

- **Poll is the truth:** every `syncS`, at start and when the IdP comes back, with the node's `apiToken`. A webhook from the IdP only triggers a poll. Synced: users (id, name, active), groups, membership, parents, the `kapsle` attribute. Never passwords. `kapsle.pin` is hidden from the node's account (§4.2); if an answer carries it all the same, the client drops it before anything is stored or logged, and an issue says the site's permission check is missing or incomplete.
- **A sync never fails as a whole.** Each grant is checked:

| Check | On failure |
|---|---|
| shape — `privilege` one of the four, `scope` matching its kind's pattern (06) | that grant is skipped; an issue |
| unknown `v` | the group's attribute is skipped; an issue |
| `node:` or `device:` naming another node | normal — it does not apply here |
| `device:` naming this node with an address it does not have | applied (it may appear later); a warning |
| `zone:` with an id no room here uses | applied; an info |

  Issues are `Issue[]` (06) on `issues`, shown in the Inspector.
- **A node-local "disabled" flag** (`disable`) wins over sync at once, until an admin clears it. A principal inactive at the IdP loses its sessions at the next sync.

## 5. Authorization

### 5.1. Privileges and marks

`view < operate < manage < administer`. What each operation needs is the type's access mark, or its default (09 §3.2); 30 never redefines a mark. The WS API and the Home API use the marks as written, for every client (29 §5). A mark is only the endpoint's attribute; it is enforced by this package's `acl` extension and nowhere else — an api without it enforces nothing, and a driver never checks a mark.

### 5.2. Scopes

```ts
interface Grant { readonly privilege: Privilege; readonly scope: Scope }
type Scope = 'site' | `node:${NodeId}` | `zone:${ZoneId}` | `device:${NodeId}/${Address}`
```

| Scope | Covers, on a node |
|---|---|
| `site` | everything |
| `node:<id>` | everything, on the node with that id |
| `zone:<id>` | home devices in rooms of that zone or of a zone below it (19 §9) |
| `device:<node>/<address>` | that one address, on that node |

- **Grants only add up.** On an address the highest privilege wins; there is no deny. A boundary is drawn in the hierarchy (19 §9), an exception is a `device:` grant.
- **Management is per home driver.** A grant reaching `<home>:manage` manages that whole driver (19 §8). A flat gets its own manager by having its own home driver — one per PLC, one per top zone in practice — and the others import its devices (19 §7).

### 5.3. The check

The `acl` extension sees exactly what the api's clients see, and decides only on that. It keeps one copy of each relayed home driver's `manage.listHierarchy`, refreshed on its `manage.hierarchyRev` (19 §9); a session keeps only its grants (§9.1).

```ts
privilege(session, address) = max(g.privilege for g in session.grants if covers(g.scope, address))
// zone: tail → group → room → zone → parent → … contains the grant's zone
allowed = privilege(session, address) >= markOrDefault(element)        // 09 §3.2
       && (!element.access?.proof || proof(session, call) ok)          // §8.2
```

| Hook | Checks |
|---|---|
| `beforeRequest` | every GET, SET, SUBSCRIBE, CALL; refused ⇒ `{ kind: 'auth', code: 'forbidden' }` (a refusal, 33 §3), the driver never sees it. ws-kit's api addresses (`$links`, `$upload` — 33 §4) and an extension's `self` addresses need only an open session; its other addresses (`$ext.<id>.…`, 33 §7) need the privilege the declaration names for the method, from a `site` or `node:<this node>` grant |
| `afterIntrospect` | drops devices below `view`, and fields below their `read`; sets `privilege` on each device it keeps (09 §4) |
| `onPush` | drops values and introspection changes for what the session may no longer see; sets `privilege` on each device it keeps in a change |

- **`privilege` of a device** is `privilege(session, address)` above, so a client can disable a control without knowing grants or zones. It is for display only: `beforeRequest` decides. It is as old as its payload; when grants grow, the client sees it as 33 §5 says.

  ```jsonc
  // ext1, a session with `view` there; `write` needs `operate` → the UI disables the switch
  { "tail": "1.unipi.ro.01", "kind": "RO", "privilege": "view" }
  ```
- **`$unreachable`** (09 §3.15): `afterRequest` and `onPush` cut the list to devices the session may `view`.
- **Grants change** (`driver-auth`'s `changes`): the session's grants are replaced; subscriptions now below `view` end.
- **On loss:** of `driver-auth` — sessions keep their grants, new connections are refused; of a home driver — its last hierarchy copy stays, and a session opened before the first copy arrives resolves no `zone:`.

## 6. Sessions and tokens

### 6.1. Node access token

Short, node-signed, a session id inside; validity is decided by the session table, so a revoke acts at once.

```jsonc
{ "typ": "at+jwt", "alg": "ES256", "kid": "house-1" }
{ "iss": "kapsle:house", "aud": "kapsle:house", "sub": "user:u-42", "sid": "s-91c",
  "iat": 1793376000, "exp": 1793376600, "acr": "l1", "auth_time": 1793370000 }
```

No grants inside — they come from the directory (§4). Signed with the node key (§11.1); `jose` (§13).

### 6.2. Lifetimes

| Secret | Where | Lives |
|---|---|---|
| node access token | shell memory, the hello, renewed in-band | 10 min |
| node session — refresh token (shell, DPoP-bound to K) or cookie (browser: HttpOnly, Secure, SameSite=Strict) | client; the node keeps a hash | 30 d idle, 30 d absolute |
| one-time local session (§7.4) | the same | single connection, ≤ 12 h, no refresh |
| IdP refresh token | shell only | the IdP's (authentik: 30 d, rotated on use) |
| ID token bound to K | shell → node, once | minutes |
| session of an app (§7.6) — refresh token | the app; the node keeps a hash | 30 d idle, 30 d absolute |
| client token (§10.1) | the script; the node keeps a hash | until the date the admin set |
| recovery code, recovery session (§7.7) | the admin; the node keeps a hash | 10 min, one use; 1 h, no refresh |
| K, B private keys | phone hardware | per install; B until biometry changes |
| K, B public keys | each node where they were registered | until removed |
| PIN hash | IdP attribute, synced; or `driver-auth` | until changed |
| node key | node, a file (§11.1) | per install; rotation §11.3 |
| sync `apiToken` | node config, sensitive (03 §4) | set by the admin |

- **Refresh tokens** are opaque, rotated on every use; reusing an old one revokes the session (RFC 9700).
- **Revocation:** `revoke`, the "disabled" flag, or the IdP (next sync). Open connections of the session close at once (§9.1).

## 7. Logins

### 7.1. Shell, site IdP

```
shell → IdP       : login in the system browser, PKCE S256, scope bound_key, DPoP key K
IdP   → shell     : ID token { sub, cnf: K }, IdP refresh token
shell → node      : POST /auth/site { idToken } + DPoP proof (K, htu = this node)
node              : signature against its copy of the IdP's keys, `aud` = clientId, K's proof, user active
                  → openSession → { access, refresh }
shell → node      : POST /auth/keys { K, B }          // first login on this node (§7.5)
```

The site has **one** kapsle app in the IdP. A node never calls the IdP to log a user in; the shell holds the IdP session and fetches a fresh bound ID token for each node it opens.

### 7.2. Browser — the node as backend for frontend

```
browser → node : GET /auth/login                 → 302 to the IdP (PKCE, state)
browser → IdP  : login
browser → node : GET /auth/callback?code         → node redeems the code (PKCE verifier) for an ID token,
                                                    uses it once, keeps nothing from the IdP
node → browser : Set-Cookie (§6.2), 302 to the SPA
browser → node : WS upgrade with the cookie; it counts only when `Origin` is `publicUrl`'s (§9.1)
```

Each node's `/auth/callback` is in the kapsle app's redirect list. Proof in a browser is a passkey registered on this node, or the PIN (§8).

### 7.3. Local IdP

The `auth` extension serves its own login page — not part of the Inspector, so the Home UI uses the same one. A browser logs in with a password or a passkey; the shell replaces `POST /auth/site` with `POST /auth/password`. Everything after the login is §6.

```
GET  /auth/login?next=<path>     the page; `site` mode: §7.2 instead
POST /auth/password              { user, password, next }   form → cookie, 303 to next
POST /auth/passkey/options       → WebAuthn request options
POST /auth/passkey               { assertion, next }        → cookie
POST /auth/logout                ends the session, clears the cookie
```

- **The page** is static HTML with one script (for the passkey), works as a plain form without it, and loads nothing from elsewhere (CSP `default-src 'self'`). A failed login returns to it with one message, the same for an unknown user and a wrong password.
- **`next`** is a path on this node (one leading `/`); anything else becomes `/`.
- **Every `POST`** with an `Origin` header must match `publicUrl`, except `/auth/token` (§7.6).
- **No password over plain `http`** (§3.4's test), except `http://localhost`: the page says to use `https`.
- **Failures** are counted and delayed like PINs (§8.2).

### 7.4. One-time local session

When the IdP cannot be reached for a new session: `POST /auth/local` with the device key and biometry (`l2`; keys registered here before) or the PIN (`l1`; hashes are synced, so any node). Single connection, ≤ 12 h, no refresh, logged.

| IdP down | Shell | Browser |
|---|---|---|
| a session on this node | works, refreshed by the node | works |
| a proof | B, or the PIN | a passkey, or the PIN |
| a new session where keys were registered | §7.4 with K + B (`l2`) or the PIN (`l1`) | passkey (`l2`) or the PIN (`l1`) |
| a new session on a node never used | §7.4 by PIN only | the same |

### 7.5. Phone keys

Two keys per install and site, both in hardware: **K** — the session key, no user prompt, DPoP; **B** — the step-up key, biometry only (`biometryCurrentSet` / `AUTH_BIOMETRIC_STRONG`). Registered **per node**, at the first online login there, never published through the IdP. When B becomes invalid (a new finger), the PIN is the fallback until the shell registers a new B while online.

### 7.6. Apps — a user from elsewhere

A web page served from elsewhere, or a program on a computer, acts for a user without seeing the password. The node is a small OAuth 2 authorization server: code flow with PKCE, public clients only. It works the same in both modes, because the login inside it is the node's own (§7.2, §7.3): in `site` mode the user logs in at the site IdP.

```
app     → browser : GET  /auth/authorize?response_type=code&client_id=dash&redirect_uri=…&code_challenge=…&code_challenge_method=S256&state=…
node              : no session → /auth/login, then back here · first time → "Allow Dash to act as you?"
node    → app     : 303 to redirect_uri?code=…&state=…
app     → node    : POST /auth/token  grant_type=authorization_code&code=…&code_verifier=…&client_id=dash&redirect_uri=…
                    → { access_token, token_type: "Bearer", expires_in: 600, refresh_token }
app     → node    : WS hello, { "type": "auth", "token": "<access_token>" }      (§9.1)
```

```ts
putApp({ id: 'dash', name: 'Dash', redirectUris: ['https://dash.lan/callback'], privilege: 'operate' })
```

- **Registered by an admin** in the Access app, on each node; the IdP does not know it. An unknown `client_id` or `redirect_uri` shows an error page and never redirects.
- **`redirect_uri`** must be equal to a registered one. A program on a computer registers `http://127.0.0.1/…`, which matches any port (RFC 8252).
- **What it may do:** the user's own grants, cut to the app's `privilege`. The highest is `manage`, so no app can change config, packages or who may do what. The cut holds for a call that a PIN makes run as another user (§8.2), too.
- **Proof** in an app session is the PIN only. `password` is not offered, because no page from elsewhere may ask for it, and a passkey works only on the node's own origin.
- **The code** lives 60 s and works once; a second use ends the session made from it. Refresh tokens rotate (§6.2). `grant_type=refresh_token` goes to the same address.
- **The consent page** sends its answer as `POST /auth/authorize`, under §7.3's rule for a `POST`, and forbids being framed.
- **CORS:** `/auth/token` answers with `Access-Control-Allow-Origin` only for the origin of a registered `redirect_uri`. Its body is a form, so a browser sends no preflight.
- **Consent** is asked once per user and app, and kept until the app is removed. For a `127.0.0.1` address it is asked every time, because any program on that computer can use it. The user sees and ends the session among their own (§3.5); `removeApp` ends all of them.
- **`GET /.well-known/oauth-authorization-server`** describes it (RFC 8414), so a standard OAuth library needs only the node's address. With a generated certificate (33 §10.1) a page from elsewhere connects only in a browser that trusts the node's authority.

### 7.7. Recovery

For an admin who cannot log in: the password is lost, the site IdP is down and no PIN or passkey is known here, or the synced groups give nobody `administer`. There is no standing backup password; access to the machine is the proof.

```
$ kapsle auth recovery-code
K7QF-29XM-4TWD      open https://byt3.lan:8401/auth/recovery — valid 10 min, one use
```

- **The command** writes the code's hash into `driver-auth`'s SQLite file (§13), and a new code replaces the last one. It runs beside the daemon and as its user (basics/01 §3.4).
- **`/auth/recovery`** is a page with one field, linked from the login page and from the page a failed IdP login ends on. Plain `http` and wrong codes are treated as in §7.3.
- **The session** is a browser session of the principal `recovery`: `administer` on `node:<this node>`, level `l2`, 1 h, no refresh. It has no key or password to prove anything with, so a call marked `proof` gets a `proofNeeded` of the kind `ack` for the whole session.
- **It leaves a trace:** a `warn` in the log for the code and for the login, `recovery` in `sessions`, and `actor` in what it changes.
- **In `local` mode** the admin then sets a new password in the Access app; `kapsle auth reset-admin` (§13) does the same without a browser. In `site` mode the directory stays read-only: what can be repaired here is the config of `driver-auth`, or taking `auth` out.

## 8. Levels and proof

### 8.1. Levels

| Level | Reached by |
|---|---|
| `l1` | a password, a site login with `amr` `pwd`, a refreshed session, the PIN |
| `l2` | the device key with biometry, a passkey with user verification, a site login with MFA |

Freshness is kept apart, as the time of each factor (`auth_time`), not as more levels. The level goes into `actor.level` (29 §5).

### 8.2. Proof

`access.proof` is binding: an api that cannot get a proof refuses the call (29 §5). A proof is for **one call**:

The frames are 33 §3's: the client sends the same request again with a `proof` member (`WireProof`); there is no other shape.

```jsonc
→ { "id": "7", "address": "home:device.local.12.unlock", "method": "CALL" }
← { "re": "7", "ok": false, "error": { "kind": "auth", "code": "proofNeeded", "kinds": ["uv", "pin", "password"], "nonce": "n-3f…", "exp": 1793376060 } }
→ { "id": "8", "address": "home:device.local.12.unlock", "method": "CALL", "proof": { "nonce": "n-3f…", "kind": "uv", "keyId": "k-iphone-b", "sig": "…" } }
← { "re": "8", "ok": true, "body": null }
```

| Kind | How | Allowed |
|---|---|---|
| `uv` | B signs `{ nonce, exp, node, sid, address, method, argsHash }` after biometry; a passkey assertion over the same in a browser | always |
| `pin` | the PIN, over the session's TLS; checked against the synced hashes | always |
| `password` | the password of the session's own user, over the session's TLS | `local` mode, a `user:` session that is not an app's (§7.6) |
| `ack` | a confirmation only | when the session proved `uv` within the last 5 minutes; always in a recovery session (§7.7) |

- **The nonce** is single use, ~60 s, bound to the call's address, method and arguments; a proof never serves another call.
- **The PIN identifies the user** and makes that one call run as them: their grants are checked, `actor` is them at `l1`; the session itself does not change. That is how a kiosk (§10) and a guest open a door.
- **PIN and password failures** are counted per source and across the site, with growing delays; the count is written before each check.

### 8.3. Rules

A rule runs inside the home driver, never through an api. A rule whose actions may call a method marked `proof` needs its author's consent when it is created or changed: the api fills `by` with the caller, `level` included, and the home driver accepts only `level: 'l2'`, recording who and when (20 §7).

## 9. The WS extensions

### 9.1. `auth`

Message framing is 33's; the content below is binding.

```jsonc
← { "type": "auth_required", "node": "house", "nonce": "n1", "time": 1793376000 }   // first, after the upgrade
→ { "type": "auth", "token": "<node access token>" }                                // a user from the shell, an app (§7.6)
→ { "type": "auth", "token": "kpt_…" }                                              // a script (§10.1)
→ { "type": "auth", "principal": "node:garden", "nonce": "n2", "sig": "…" }          // a key principal (§10, §11.2)
← { "type": "auth_ok", "principal": "user:u-42", "level": "l1", "exp": 1793376600 } // + "sig" for a key principal
← { "type": "auth_invalid", "code": "expired" }                                      // then close
```

- **Nothing before `auth_ok`.** 10 s to authenticate; no token ever in a URL.
- **A browser** with a valid cookie gets `auth_ok` at once, without `auth_required`.
- **The cookie counts only with `publicUrl`'s `Origin`.** A browser sends cookies by itself, so a page from elsewhere could otherwise act as the user. With another `Origin`, or none, the cookie is ignored and the client gets `auth_required`: a page from elsewhere connects with a token: for its user (§7.6), or of its own (§10.1).

```text
Origin = publicUrl's, cookie       → auth_ok
Origin = http://other.example      → auth_required, with a cookie too; a valid token → auth_ok
no Origin (shell, PLC, script)     → auth_required
```

- **Renewal in-band:** another `auth` with a fresh token on the open socket — a control message the extension owns (33 §7). Without one, the api closes at `exp` + 30 s.

Close codes 4401, 4403, 4408 and 4410 are 33 §2's list.

- On `auth_ok` it calls `grantsOf` and keeps the grants, the level and `sid` in `session.state.auth` for `acl`; `changes` keeps them current.
- Other extensions read the principal from `session.state.auth` too — the Inspector's user data (34 §5). They are listed after `auth`; without `auth` the key is absent. `ui` does not import `driver-auth`: it checks that the value has a string `principal`, and uses nothing else of it.

```ts
// @kapsle/driver-auth — the type of `session.state.auth` (33 §7)
interface AuthState {
  readonly principal: string;          // 'user:u-42', 'node:garden', 'client:wall' — §2
  readonly grants: readonly Grant[];   // §5.2
  readonly level: 'l1' | 'l2';         // §8.1
  readonly sid: string;
}
```

### 9.2. `acl`

§5.3 and §8.2. It also fills every `actor` member (29 §5) from `session.state.auth`, or from the PIN's user for that call, or — from a delegating peer — keeps the one it was sent (§11.4). ws-kit has removed these members before the hook runs, so `acl` reads the peer's from `ctx.sent` (33 §5). It checks the `argsHash` of a proof (§8.2) against `ctx.sent` too: the client made it over what it sent.

## 10. Enrolled clients

> The device side — the page a tablet opens to enrol — is designed in #169.

A kiosk-like device — a wall panel, a kitchen tablet — is a principal of its own, `client:<id>`, never an anonymous session.

```
admin (Inspector) → enrolClient { id: 'kitchen-tablet' } → QR: publicUrl + node key fingerprint + one-time code (10 min)
tablet            → POST /auth/enrol { code, key: <its public key> }   // TLS pinned to the fingerprint
node              : the key is the client's; from now on the hello with the key (§9.1)
```

- Its grants come from its groups like anyone's (`panel:flat3`). Its name is in the log.
- **Proof on it is the PIN** of the person at it (§8.2).
- **Where the record lives** follows §4.1: with a site IdP, the admin creates the service account and the enrolment writes nothing to the IdP — the node shows the key to paste into `kapsle.clientKeys`, and the client works once the replica syncs it; with a local IdP, `enrolClient` stores it at once.

### 10.1. Scripts

A program that acts for itself, not for a user — a backup job, a logger, Node-RED — is a `client:<id>` too, and logs in with a token.

```
admin (Access) → createToken { client: 'logger', label: 'nas', expires: 2028-01-02 } → kpt_Zk3…   shown once
script         → { "type": "auth", "token": "kpt_Zk3…" }
node           → { "type": "auth_ok", "principal": "client:logger", "level": "l1", "exp": 1830384000 }
```

- **The token** is `kpt_` and 256 random bits. The node keeps its SHA-256, its label, its dates and when it was last used.
- **What it may do** comes from the client's groups (§4.1), as for a kiosk. In `local` mode `putClient` makes the record; in `site` mode the service account at the IdP is the client, and the token is this node's alone.
- **`expires` is required.** The connection closes then, as for any `exp` (§9.1). 14 days before, `issues` names the token.
- **`revokeToken`**, and disabling or removing the client, close its connections at once. One client may hold several tokens, so a new one can be rolled out before the old one is revoked.
- **No token over plain `http`** (§3.4's test), except from the machine itself.
- **Proof:** a call marked `proof` needs the PIN of a person (§8.2). A script has none, so such a call is refused.

## 11. PLC to PLC

> Not in the first coding batch (M4): designed here, built in #48.

### 11.1. Node key

An ECDSA P-256 key pair, the file `node-key.pem` of 33 §10.1. Whoever needs it first makes it, the ws api for its certificate or `driver-auth`, through one function of ws-kit; `driver-auth` takes the key that is there. The private key never leaves the node; the public key and its fingerprint are shown in the Inspector as text and QR. It signs the node's access tokens (§6.1), the node's certificate authority (33 §10.1), and its hello as a peer.

### 11.2. Connecting

Both sides prove themselves; no clock is needed between them:

```
garden ──WS──► house
house  → auth_required { node: 'house', nonce: n1 }
garden → auth          { principal: 'node:garden', nonce: n2, sig: sign(garden.key, n1 ‖ 'house' ‖ n2) }
house  : verify with garden's key from the directory → node:garden → its grants
house  → auth_ok       { principal: 'node:garden', sig: sign(house.key, n2 ‖ 'garden') }
```

`RemoteLink` (09 §3.12) and 19 §7's peer link do this from the calling side. After `auth_ok` the peer is a session like any user's.

| Mode | The peer |
|---|---|
| site IdP | a service account `node:<id>` with `kapsle.nodeKey`; **only from the IdP** — `pairPeer` refused |
| local IdP | `pairPeer`: the peer's QR or code, approved in the Inspector |

### 11.3. Rotation and revocation

A new key is published beside the old one; both are accepted until the old one is removed. Revocation: the account disabled at the IdP (next sync), or `disable` on this node (at once).

### 11.4. Delegation

A call relayed for a user — Petr unlocks a `DoorLock` imported from `garden`: `house`'s api checks Petr and his proof, `house`'s home driver forwards the call over its peer link, and `garden` sees `node:house`.

- **A peer with `kapsle.delegate: true`** may pass a user on. `garden` keeps the `actor` members it was sent, sets `via: 'node:house'` (29 §5), and treats `access.proof` as met: the calling node's copy of the device has the same type, so its own gate asked for the proof.
- Its own grants are still checked: `node:house` needs `operate` on the lock at `garden`.
- A peer without the flag gets `actor` overwritten with itself, and a `proof` call is refused.

## 12. Names and TLS

- **One canonical name per node** (`byt3.t86.cz`), its `publicUrl` (33) — one origin, so one cookie, one passkey, one redirect URI. At home, split-horizon DNS points it to the LAN address; hairpin NAT is the fallback.
- **The node holds its own certificate** for that name (from files, 33 §10.1; by itself from Let's Encrypt → #46), so the LAN never depends on a reverse proxy. A reverse proxy for the public side is optional; `X-Forwarded-*` is believed only from `trustedProxies` (33).
- **`.local`** (mDNS) only for discovery and a redirect to `publicUrl` — never a second login origin.
- **The shell** finds a node on the LAN by mDNS (`_kapsle._tcp`, with `nodeId` and the key fingerprint), connects to its LAN address and checks it as the canonical name (SNI) or by the pinned node key; elsewhere it uses `publicUrl`. It offers advertised nodes to add, confirmed by the fingerprint.
- **A generated certificate** (33 §10.1) for a node with no domain: secure in the shell by pinning the node key. A browser warns until the node's authority is installed; after that it does not, and passkeys work on a name, never on an IP address. `publicUrl` should be a name for another reason too: when an address changes, the login stops working.
- **Passkey RP ID** is the node's host, or the site's parent domain (`t86.cz`) when all nodes share it.

## 13. Storage and secrets

| What | Where |
|---|---|
| directory copy, sessions (hashed refresh tokens), registered keys, PIN and password hashes, failure counters, issues | `driver-auth`'s SQLite file, 0600 |
| node key | `<state dir>/tls/node-key.pem`, 0600 (33 §10.1) |
| hashes of client tokens and of the recovery code, apps, consents | `driver-auth`'s SQLite file |
| `apiToken` | secrets (03 §4) |
| tokens | `jose` (ES256 JWT); the IdP side with `openid-client` (OIDC discovery, code flow, JWKS). §7.6 is own code on `jose`, not `oidc-provider`: one flow, public clients, no ID token |
| PIN and password hashes on a local IdP | Argon2id (`crypto.argon2`; scrypt where missing) |

**Lost admin access:** §7.7. In `local` mode also `kapsle auth reset-admin` on the machine, which sets a new password for the admin in `driver-auth`'s SQLite file (the file's 0600 mode is the proof of access to the machine). The config holds only the file's path and, in `site` mode, the sync `apiToken` — never users or hashes, and KV is not used for them. In `site` mode `reset-admin` is refused and names `recovery-code`.

**Clock:** after a power cut with no NTP and no IdP, the saved time is used — behind, never ahead — and new offline sessions are logged. `auth_ok` carries the node's time.

## 14. Example flows

| Flow | Steps |
|---|---|
| Petr opens the Home UI on his phone at home | mDNS finds `house` → §7.1 if no session (else refresh) → hello (§9.1) → `acl` filters introspection to flat 3 and common |
| Petr unlocks the front door | §8.2 `proofNeeded` → Face ID signs with B → `unlock` runs with `actor` Petr, `l2` |
| An admin in a browser | §7.2 → Inspector over the WS API with `administer @ node:house` |
| A guest at the kitchen tablet | the tablet's own session (§10) shows the lights; the door asks for a PIN → the guest's PIN → the call runs as the guest |
| The NAS with authentik is off | open sessions go on; a new phone session by PIN (§7.4); sync waits; `sync` shows the IdP unreachable |
| `garden` imports `house`'s devices | §11.2 hello with node keys → `node:garden` gets `view` on what it imports (19 §7) |

## 15. Testing

Tier 1 (basics/03), with a `FakeClock`, a `FakeIdp` (§15.1), fixture grants and a fixture hierarchy — no socket, no running IdP:

- **Check:** a tenant of flat 3 lists only flat 3 and common devices; SET on another flat is `forbidden`; moving a device out of the zone (`hierarchyRev`) ends its subscription; `device:` and `node:` grants for another node grant nothing here; `$unreachable` names only devices the session may `view`; each device of an introspection, full or change, carries the session's own `privilege`, the highest of its grants there.
- **Sync:** a malformed grant is skipped with an issue and the group's other grants apply; an unknown `v` skips the attribute; a clear PIN in an answer is dropped and raises an issue; the disabled flag wins over a sync.
- **Proof:** a nonce used twice, for another address or other arguments, or after `exp` is refused; `ack` passes only within 5 min of `uv`; a PIN call runs as the PIN's user with their grants; failures add delay.
- **Password proof:** passes for the session's own user; wrong password adds delay; refused for a `client:` session and in `site` mode.
- **Management:** `last-admin`, `in-use`, `cycle`; every `local` method is `site-managed` in `site` mode.
- **Own account:** a user with only `zone:` grants reads `$ext.auth.me`; no address reaches another user's data; `passkey-add` 6 min after the login is `login-again`.
- **In clients:** `inClients: 'forbidden'` fields of `driver-auth` never appear in a client's introspection and answer `unknown-address` (33 §5), even with `auth` in `drivers:`.
- **Enrolment:** a code works once and for 10 min; a client's key from another node is refused.
- **Client tokens** (§10.1): a token opens a session with its client's grants; after `expires`, `revokeToken` or `disable` it is refused and its connections close; `issues` names it 14 days before; the stored record holds no token; a `proof` call is refused.
- **Apps** (§7.6): an unregistered `redirect_uri` does not redirect; a wrong `code_verifier`, an old code and a second use are refused, and the second use ends the session; an admin's app session has at most `manage`, also in a call with an admin's PIN; `proofNeeded` there offers `pin` alone; `http://127.0.0.1/cb` matches any port.
- **Recovery** (§7.7): a code works once and for 10 min, and a new one replaces it; the session has `administer` on this node only, passes `proof` with `ack`, and ends after 1 h; `reset-admin` in `site` mode is refused.

**Tier 2/3 (E2E)** — cases that join modules or touch a transport:

Against a fixture IdP — a `FakeIdp` served over HTTP: OIDC discovery, JWKS, token endpoint, the directory REST API — a fixture home driver and `ws-kit`:

- **Hello:** nothing before `auth_ok`; 4408 after 10 s; a valid cookie with a foreign `Origin`, or with none, → `auth_required`, and a valid token there → `auth_ok`; renewal keeps the socket; 4410 at `exp` + 30 s; revoke closes with 4403 at once.
- **Site login:** a bound ID token without K's DPoP proof, with another node's `htu`, or for an inactive user is refused; with it, a session opens without any call to the fixture IdP.
- **Login page:** a password login sets the cookie and redirects to `next`; a foreign `next` goes to `/`; a foreign `Origin` and plain `http` are refused.
- **Setup:** §3.4's three writes against a ws api with `public` and no `publicUrl` end at the login page; `public` is gone and `publicUrl` is the one entered.
- **Browser:** the callback sets the cookie with HttpOnly, Secure, SameSite=Strict; the node keeps no IdP token.
- **An app from another origin** (§7.6), in both modes: a page logs in through the node with a standard OAuth library, connects, and is refused `main:apply`; a page whose origin is not registered cannot read `/auth/token`.
- **Recovery** (§7.7): with the fixture IdP stopped, the code of the CLI gives an Inspector session that changes the config.
- **Offline:** with the fixture IdP stopped, sessions refresh; §7.4 by PIN works on a fresh node; by K + B only where registered.
- **Peers:** the hello fails with a wrong key or a replayed nonce; a peer without `delegate` gets `actor` overwritten and `proof` refused; with it, `via` is set.

### 15.1. Fakes

In `driver-auth/testing` (`basics/03-Testing.md` §1.1.6). In `site` mode the driver asks the IdP two things: its keys (to check an ID token, §7.1) and its directory (sync, §4.3). Both go through a small seam, so Tier 1 has no HTTP.

```ts
interface IdpClient {                                   // the real one: `openid-client` and the directory REST API (§13)
  keys(): Promise<JSONWebKeySet>
  directory(apiToken: string): Promise<DirectorySnapshot>   // users (id, name, active), groups, membership, parents, attributes — §4.3
}
// driver-auth takes it as deps?: { idp?: IdpClient }

class FakeIdp implements IdpClient {
  constructor(opts?: { apiToken?: string })              // `directory` with another token rejects `unauthorized`
  user(id: string, o?: { name?: string; active?: boolean }): this
  group(id: string, o?: { parents?: string[]; members?: string[]; attributes?: Record<string, string> }): this   // attribute values are raw strings, so a malformed grant is a string
  setActive(userId: string, active: boolean): void
  down(on = true): void                                  // `keys` and `directory` reject — §14, the IdP is off
  idToken(claims: { sub: string; aud: string; cnf?: JWK; exp?: number }): Promise<string>   // signed with the fake's current key
  rotateKeys(): void
  readonly calls: readonly { method: 'keys' | 'directory'; apiToken?: string }[]
}

const idp = new FakeIdp({ apiToken: 't' })
idp.group('flat-3', { attributes: { kapsle: '{"v":1,"grants":[…]}' }, members: ['anna'] }).user('anna')
```

It is behavioural: it holds a directory and a key pair, and a token it signs verifies against its own `keys()`. A test builds the world with the same calls in Tier 1 and over HTTP in Tier 2.

**It is thin on purpose.** It promises our `DirectorySnapshot`, not authentik's wire format; keys and tokens are standard (`jose`). What can drift from authentik is the real `IdpClient`'s mapping of authentik's answers to `DirectorySnapshot`, so that is what is checked against captured answers.

**Contract.** `idpClientContract(make)`: a token the fake signs verifies against its own `keys()`; a wrong `apiToken` is `unauthorized`; an inactive user is listed with `active: false`; group parents and membership round-trip; `kapsle` attributes arrive as raw strings; an unreachable IdP is a distinct failure. It runs three ways: against `FakeIdp` in Tier 1; in Tier 2 (`tests/e2e/sim/contract/`) against the real `IdpClient` over a replay server serving answers captured from authentik (`fixtures/captured/idp/`: discovery, JWKS, a page of users, a page of groups). Next to them, a handwritten `DirectorySnapshot` (`fixtures/handwritten/idp/`) is what the client must produce, and what `FakeIdp` built from the same world must equal.

The third run is live, against a real authentik (basics/03 §1.2.8). `tests/e2e/authentik/` holds its compose file (version pinned) and a seed that builds the world of the handwritten snapshot over authentik's API: an active and an inactive user, a parent group, a good and a malformed `kapsle` attribute, and the node's limited account, and the permission checks of §4.2 with a made-up PIN. The seed waits until that account no longer sees the PIN, and fails after 2 minutes; only then does it capture. The seed uses the admin token, the client only the node account's `apiToken`. The same run writes the captured answers, again after every change of the pinned version.

A real IdP signs no token on the fake's behalf and is not switched off by `down()`, so `make` supplies both:

```ts
make(): Promise<{
  idp: IdpClient; apiToken: string
  idToken(sub: string): Promise<string>   // FakeIdp signs; live: authentik issues
  down(): Promise<void>                   // live: stops the server
}>
```

## 16. Open

- **PIN uniqueness** is the admin's for now; generated PINs and a check that does not leak other users' PINs → #36, with the IdP's PIN flow for the 2N.
- **The PIN check (§4.2).** `hidden_fields` is a preview feature of authentik. Seen on 2026.11.1: it needs no licence; it did not always hold 5 s after it was added. Not tested: other endpoints, `ordering`, what the LDAP outpost returns under it, and the LDAP name of the nested attribute (authentik sanitizes periods).
- **PIN hashes on nodes.** A 6-digit PIN can be brute-forced from `pinHash`, Argon2id or not; whoever reads a node's `driver-auth` file can learn the PINs.
- **Hardware and IdP facts**, settled on hardware or by test (#30): the Patron's RTC and TPM; `crypto.argon2` in the Node build on Unipi; the §5.3 check on a Cortex-A53; authentik's `amr` after an in-flow step-up and its group API for incremental sync; the PIN format Access Commander reads over LDAP (#36); Chrome's Local Network Access for WebSockets.
