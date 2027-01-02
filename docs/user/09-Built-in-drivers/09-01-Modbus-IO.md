# 09.01 — Connect Modbus extensions and sensors

The `modbus-io` driver turns the devices of one Modbus line into inputs, outputs and sensors with names. For plain registers use the [Modbus line](09-05-Modbus-line.md).

## Using it

One instance is one line. List each device with its Modbus address (`unit`, 1–255) and its type (`definition`):

```yaml
drivers:
  EXT:
    type: modbus-io
    transport: { kind: modbus-rtu, path: /dev/ttyNS0, baudRate: 19200, parity: none }
    devices:
      - { unit: 1, definition: modbus/unipi/xs11 }
      - { unit: 7, definition: modbus/unipi/iaq-th }
apis:
  ws:
    type: ws
    drivers: [EXT]
    extensions: [{ use: public }]    # no login
```

| `definition` | Device |
|---|---|
| `modbus/unipi/xs11` | Extension xS11: 12 inputs, 13 relays |
| `modbus/unipi/xs51` | Extension xS51: 4 inputs, 5 relays, 4 analog inputs, 4 analog outputs |
| `modbus/unipi/xg18` | Extension xG18: temperatures |
| `modbus/unipi/iaq-th` | indoor air sensor |
| `modbus/unipi/iaq-thc` | indoor air sensor with CO₂ |

These come with the `@kapsle/unipi` plugin.

kapsle does not search the line for devices. Set `unit` and `parity` as the device has them. A Unipi device reads its DIP switches when it powers up:

| DIP switches | `unit` | `parity` |
|---|---|---|
| any is ON | set by the switches | `even` |
| all are OFF | 15 | `none` |

A Modbus TCP gateway works too: `transport: { kind: modbus-tcp, host: 192.168.1.50, port: 502 }`.

With `public` the [WebSocket API](../04-Configuration/04-01-WS-API.md#who-may-connect) has no login: **anyone who reaches it can switch your relays.**

## Read and switch

Save as `io.mjs` and run `node io.mjs`:

```js
import { createClient } from '@kapsle/client';

const client = createClient({ url: 'ws://localhost:8401/ws' });
client.onState(async (state) => {
  if (state !== 'open') return;
  await new Promise((done) => setTimeout(done, 3000));     // the first scan
  console.log(await client.get('EXT:1.unipi.di.01'));      // { value: true, counter: 1, polled: … }
  console.log(await client.get('EXT:7.sensor.temp.01'));   // { value: 21.5, polled: … }
  await client.set('EXT:1.unipi.ro.01', true);             // relay 1 on
  client.close();
});
```

An address is `<instance>:<unit>.<kind>.<channel>`. `polled` says when the value was read (`readAt`) and whether it is old (`stale`). To get each new value, use `client.subscribe(address, (e) => console.log(e.value))` and do not close the client.

`EXT:7.typeInfo` tells what the config names for unit 7, also while the device does not answer:

```json
{ "definition": "modbus/unipi/iaq-th", "vendor": "unipi", "device": "iaq-th", "name": "Unipi IAQ sensor" }
```

## Change how often it reads

```yaml
    rates: { fast: 200, slow: 5000 }    # milliseconds; these are the defaults
```

Each definition reads inputs and outputs at `fast`, and counters, settings or sensors at `slow`.

On a serial line, kapsle logs at start how long one read of everything takes (`cycleTimeMs`) and how busy the reads keep the line (`busLoadPercent`). It warns, but still runs, when:

- the line is busy more than 50 % of the time, or
- one read of everything takes over 625 ms and a device has a watchdog (xS11, xS51).

Then raise `baudRate` (on the devices too), raise the rates or move devices to another line.

## Add your own device

Describe it in a file under the config directory (`/etc/kapsle/`; for a user on Linux `~/.config/kapsle/`). For `definition: custom/modbus/acme/th-1` the file is `hw_definitions/custom/modbus/acme/th-1.yaml`:

```yaml
schema: 1
id: custom/modbus/acme/th-1
transport: modbus
vendor: acme
device: th-1
name: Acme temperature sensor
handshake: none        # the device has no identity to check

blocks:                # what to read; `rate` is `fast` or `slow`
  - { id: temp, type: inputReg, start: 0, count: 2, rate: slow }

features:              # what it becomes: EXT:<unit>.sensor.temp.01
  - kind: sensor.temp
    count: 1
    value: { inputReg: { addr: 0, encoding: float32 } }    # low word first
```

To change a shipped definition, copy it to a `custom/` id and edit the copy.

## When it does not work

| You see | What to do |
|---|---|
| `not-ready`, and the log names a unit and a definition | `EXT` did not start: correct the `definition`, fix your file or install the plugin |
| the log says two devices `both name unit` | give each device its own `unit`. In the static config, kapsle does not start |
| `unreachable` | wait 3 s after start. Then check wiring, `unit`, `baudRate`, `parity` and that `definition` matches the device |

A device that does not answer does not stop the others. kapsle tries it again every 5 s.

## For plugin developers

Your package can ship a new device for this driver. Contribute these [plugin kinds](../06-Plugin-development.md):

| Kind | Needed when |
|---|---|
| `hw-definition`, id `modbus/<vendor>/<device>` | always: the file above |
| `device` | no existing `kind` fits |
| `modbus-binder` | registers need more than the file can say |
| `modbus-handshake` | kapsle shall check the identity of the device |
