# 04.01 — Open the WebSocket API

The `ws` API gives scripts, apps and other nodes access to your drivers over one WebSocket.

```yaml
drivers:
  SYS:
    type: system
apis:
  ws:
    type: ws
    drivers: [SYS]    # what clients reach; '*' is every driver
```

**The API is open:** it has no login yet. Anyone who reaches the port can use every driver listed here. Allow only trusted hosts, with a firewall or `listen.host: 127.0.0.1`.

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

To get each new value, use `client.subscribe('SYS:load', (e) => console.log(e.value))` and do not close the client. It reconnects on its own.

## Change the settings

All keys are optional.

```yaml
apis:
  ws:
    type: ws
    drivers: ['*']
    publicUrl: https://plc.example.com:8401
    listen:
      port: 8401
      tls: { certFile: /etc/kapsle/tls.crt, keyFile: /etc/kapsle/tls.key }
```

| Key | Default | What it does |
|---|---|---|
| `listen.host`, `listen.port` | `0.0.0.0`, `8401` | where it listens. Two APIs cannot share a port |
| `listen.tls` | no TLS | `certFile` and `keyFile`, both needed. The URL becomes `wss://` |
| `publicUrl` | `http(s)://<hostname>:<port>` | the address browsers use, see below |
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
| a browser page gets HTTP 403 | set `publicUrl` to the scheme, host and port the page is opened from |

Scripts send no `Origin` header, so `publicUrl` does not affect them.
