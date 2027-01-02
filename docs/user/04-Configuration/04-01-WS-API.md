# 04.01 — Open the WebSocket API

The `ws` API gives scripts, apps and other nodes access to your drivers over one WebSocket.

```yaml
drivers:
  SYS:
    type: system
apis:
  ws:
    type: ws
    drivers: [SYS]    # what clients reach; '*' is every driver but main
    extensions: [{ use: public }]    # everyone may connect
```

## Who may connect

Exactly one of the `extensions` decides it. With none or two, the configuration is refused. Built in is only `public` so far; a plugin can bring another one.

**`public` means no login.** Anyone who reaches the port can use every driver in `drivers`. Allow only trusted hosts, with a firewall or `listen.host: 127.0.0.1`.

**Any web page can connect too.** A page from the internet, open in a browser on a trusted host, can use the API. A firewall or `127.0.0.1` does not stop it.

## Check that it runs

It listens on port 8401, on all network interfaces, without TLS.

```bash
curl http://localhost:8401/health     # {"ok":true}
```

## Read a value from a script

Use `@kapsle/client` (Node.js 24). Save as `load.mjs` and run `node load.mjs`:

```js
import { createClient } from '@kapsle/client';

const client = createClient({ url: 'ws://localhost:8401/ws' });
client.onState(async (state) => {
  if (state !== 'open') return;          // requests work only when open
  console.log(await client.get('SYS:load'));
  client.close();
});
```

To get each new value, use `client.subscribe('SYS:load', (e) => console.log(e.value))` and do not close the client. It reconnects on its own, with a wait of up to 10 seconds between attempts. `client.reconnect()` ends the wait and connects at once.

## Get texts in your language

Modules can ship labels and hints in several languages. Without `l10n`, a client gets all of them: `{"en": "Kitchen", "cs": "Kuchyně"}`. With `l10n`, it gets one: `"Kuchyně"`.

```yaml
apis:
  ws:
    type: ws
    drivers: [SYS]
    extensions:
      - { use: public }
      - { use: l10n, config: { defaultLang: cs } }
```

A client asks for its language when it connects:

```js
const client = createClient({
  url: 'ws://localhost:8401/ws',
  hello: () => ({ lang: ['de', 'cs'] }),   // most wanted first
});
```

- Without `lang`, the `Accept-Language` header counts (browsers send it), then `defaultLang`.
- A text that has none of the wanted languages comes in English.
- `lang: '*'` gives all languages, for example to a node that passes texts on.
- To change the language on an open connection, send `{"type":"setLang","lang":["en"]}`. Then read the introspection and the values again.
- Names that users typed, logs and error details are not translated.

| Key in `config` of `l10n` | Default | What it does |
|---|---|---|
| `defaultLang` | `en` | language for a client that names none |
| `cacheEntries` | 64 | translated introspections kept in memory |

If you also use the `acl` extension, list `l10n` after it. In the other order, a user may see data of another user.

## Change the settings

All keys except `extensions` are optional.

```yaml
apis:
  ws:
    type: ws
    drivers: ['*']
    extensions: [{ use: public }]
    publicUrl: https://plc.example.com:8401
    listen:
      port: 8401
      tls: { certFile: /etc/kapsle/tls.crt, keyFile: /etc/kapsle/tls.key }
```

| Key | Default | What it does |
|---|---|---|
| `extensions` | none | [who may connect](#who-may-connect) and extra functions. Built in: `public`, [`l10n`](#get-texts-in-your-language), `inspector` (the Inspector UI) |
| `listen.host`, `listen.port` | `0.0.0.0`, `8401` | where it listens. Two APIs cannot share a port |
| `listen.tls` | no TLS | `certFile` and `keyFile`, both needed. The URL becomes `wss://` |
| `publicUrl` | none | the address people open, with `http://` or `https://`. A page opened on a `.local` name is redirected to it. It does not limit who can connect. `public` does not need it; an extension with a login can |
| `trustedProxies` | none | IPs or CIDRs of reverse proxies whose `X-Forwarded-*` headers are believed |
| `mdns` | `true` | announce the API on the local network as `_kapsle._tcp` |
| `upload.maxBytes`, `upload.maxRefs` | 50 MiB (`52428800`), `2` | size of one upload, and uploads held per connection |

`limits` can override these:

| Key in `limits` | Default | Limits |
|---|---|---|
| `maxSessions` | 64 | connections at the same time |
| `maxMessageBytes` | 1048576 | size of a message from a client |
| `maxSubscriptions` | 10000 | subscriptions per connection |
| `defaultTimeoutMs`, `maxTimeoutMs` | 5000, 600000 | time for a request |
| `highWaterBytes`, `stallMs` | 1048576, 30000 | a slow client: if more bytes than this wait for it for this long, it is disconnected |

A change of these settings restarts the API. Clients must connect again.

## When it does not work

| You see | What to do |
|---|---|
| the API does not start, the log names the port | another program or API uses it: set `listen.port` |
| the log says `No extension decides who may connect` | add `{ use: public }` to `extensions`. Until then kapsle does not start; with the API in the [dynamic config](04-02-Dynamic-config.md), only the API is missing |
