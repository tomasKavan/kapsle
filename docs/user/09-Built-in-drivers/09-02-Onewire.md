# 09.02 — Read 1-Wire sensors

## Set up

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
    extensions: [{ use: public }]    # no login
```

With `public` the [WebSocket API](../04-Configuration/04-01-WS-API.md#who-may-connect) has no login: **anyone who reaches it can use your drivers.**

On a Unipi controller use `source: autogen` instead of `manual` and `transport`. The address of `owserver` then comes from `/etc/kapsle/autogen-onewire.yaml`, which [`kapsle-unipi` writes](../02-Getting-started/02-03-Unipi.md#2-check-the-hardware-configuration). Without this file `OW1` does not start, and the log names it.

## Find and adopt sensors

A sensor has no value until you **adopt** it. Save as `adopt.mjs` and run `node adopt.mjs`:

```js
import { createClient } from '@kapsle/client';

const client = createClient({ url: 'ws://localhost:8401/ws' });
client.onState(async (state) => {
  if (state !== 'open') return;
  console.log(JSON.stringify(await client.call('OW1:discover'), null, 2));

  // Use the ids from your own list.
  await client.call('OW1:store', { romId: '2867C6697351FF', label: 'Boiler room' });
  await client.call('OW1:store', {
    romId: '2649A3F1000000',
    endpoints: { 'HIH4000/humidity': { enabled: true }, VDD: { scanFactor: 10 } },
  });
  client.close();
});
```

`discover` scans the bus and answers a list. Here are two entries of it, a DS18B20 and a chip that kapsle does not know:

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
- kapsle knows the DS18B20 (family `28`) and the DS2438 (family `26`). A device without `definition` cannot be adopted: [add its chip](#add-or-change-a-chip).

`store` keeps the sensor, also after a restart:

- `label` is its name.
- `endpoints` is per `attribute`: `enabled: true` or `false` adds or removes a value. The DS2438 humidity values are off until you enable one.
- `scanFactor: 10` reads a value only on every 10th scan, the first time too.
- Call `store` again to change something. What you leave out stays as it was.

To forget a sensor: `await client.call('OW1:remove', { romId: '2867C6697351FF' })`.

## Read the values

The address is `OW1:<romId>` for a chip with one value, else `OW1:<romId>.<attribute>`. kapsle reads the bus every 60 s, so **wait a minute after `store`**; until then `get` fails with `unreachable`. Save as `read.mjs` and run `node read.mjs`:

```js
import { createClient } from '@kapsle/client';

const client = createClient({ url: 'ws://localhost:8401/ws' });
client.onState(async (state) => {
  if (state !== 'open') return;
  console.log(await client.get('OW1:2867C6697351FF'));
  console.log(await client.get('OW1:2649A3F1000000.HIH4000/humidity'));
  client.close();
});
```

```text
{ value: 21.5, polled: { readAt: 1798538846, stale: false } }
{ value: 41.5, polled: { readAt: 1798538846, stale: false } }
```

To get each change, use [`client.subscribe`](../04-Configuration/04-01-WS-API.md) with the same address.

## When something does not answer

| What you see | Meaning |
|---|---|
| `stale: true` | the last read failed; this is the old value |
| `get` fails with `unreachable`, the address is in `OW1:$unreachable` | the sensor stopped answering: two or more scans in a row failed and no value of it can be read. With `scanFactor` this can take longer |
| `discover` fails with `unreachable`, `OW1:$health` is `degraded` | `owserver` does not answer; `detail` says why |

kapsle keeps trying, and the values come back on their own.

## Add or change a chip

Put a file in `/etc/kapsle/hw_definitions/custom/onewire/<vendor>/<device>.yaml`. It replaces the shipped chip with the same family code. Example: all your DS2438 boards have only temperature and an HIH4000 sensor, so save this as `custom/onewire/acme/ds2438-hih4000.yaml`:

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
| `scan.intervalMs` | 60000 | how often the values are read; longer if the reads do not fit, with a warning in the log |
| `discovery.intervalMs` | 60000 | how often the bus is searched for devices |
| `transport.port` | 4304 | port of `owserver` |
| `transport.timeoutMs` | 5000 | time for one request to `owserver` |
