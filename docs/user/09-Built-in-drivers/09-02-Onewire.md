# 09.02 — Find the devices on a 1-Wire bus

> Not implemented yet, except finding the devices on the bus.

**Will cover:** reading sensor values, adopting and naming sensors.

**Source:** [16](../../dev/design/kapsle/16-Onewire-driver.md)

## Using it

The `onewire` driver reaches the bus through `owserver` (Debian package `owserver`), which must run already.

```yaml
drivers:
  OW1:
    type: onewire
    source: manual
    transport: { host: 127.0.0.1, port: 4304 }    # where owserver listens
apis:
  ws:
    type: ws
    drivers: [OW1]
```

The [WebSocket API](../04-Configuration/04-01-WS-API.md) has no login yet: **anyone who reaches it can use your drivers.**

Save as `find.mjs` and run `node find.mjs`:

```js
import { createClient } from '@kapsle/client';

const client = createClient({ url: 'ws://localhost:8401/ws' });
client.onState(async (state) => {
  if (state !== 'open') return;
  console.log(JSON.stringify(await client.call('OW1:discover'), null, 2));
  client.close();
});
```

`discover` scans the bus and answers a list. Here a DS18B20 and a chip that kapsle does not know:

```json
[
  {
    "romId": "2867C6697351FF", "familyCode": "28", "present": true, "adopted": false,
    "definition": {
      "id": "onewire/dallas/ds18b20",
      "name": "Dallas DS18B20 digital thermometer",
      "features": [{ "attribute": "temperature", "kind": "sensor.temp", "enabled": true }]
    }
  },
  { "romId": "3A1122334455FF", "familyCode": "3A", "present": true, "adopted": false }
]
```

- `romId` is the id `owserver` shows (`28.67C6697351FF`) without the dot.
- A device without `definition` is unknown: add its chip, see below.
- kapsle knows the DS18B20 (family `28`) and the DS2438 (family `26`).

## On a Unipi controller

```yaml
drivers:
  OW1:
    type: onewire
    source: autogen
```

The address of `owserver` then comes from `/etc/kapsle/autogen-onewire.yaml`, which `kapsle-unipi` writes. Without this file `OW1` does not start, and the log names it.

## Add or change a chip

Put a file in `/etc/kapsle/hw_definitions/custom/onewire/<vendor>/<device>.yaml`. It replaces the shipped chip with the same family code. Example: your DS2438 boards have an HIH4000 humidity sensor, so save this as `custom/onewire/acme/ds2438-hih4000.yaml`:

```yaml
schema: 1
id: custom/onewire/acme/ds2438-hih4000    # as the path says
transport: onewire
vendor: acme
device: ds2438-hih4000
name: "DS2438 with HIH4000"
identifies:
  familyCode: "26"
features:
  - kind: sensor.temp              # or sensor.voltage, sensor.humidity
    attribute: temperature         # the name in owserver
  - kind: sensor.humidity
    attribute: HIH4000/humidity
```

Restart kapsle after you change a chip file. A faulty file, or two custom files with one family code, stops the driver from starting.

## Settings

| Key | Default | What it does |
|---|---|---|
| `discovery.intervalMs` | 60000 | how often the bus is scanned by itself |
| `transport.port` | 4304 | port of `owserver` |
| `transport.timeoutMs` | 5000 | time for one request to `owserver` |

## When owserver does not answer

kapsle starts anyway and keeps trying. `discover` fails with `unreachable`, and `GET OW1:$health` says why:

```json
{ "state": "degraded", "since": 1798535504,
  "detail": "owserver at 127.0.0.1:4304 does not answer: connect ECONNREFUSED 127.0.0.1:4304" }
```
