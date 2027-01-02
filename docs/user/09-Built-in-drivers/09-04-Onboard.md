# 09.04 — Use the I/O of a Unipi controller

The `onboard` driver gives names to the inputs and outputs of a Unipi Patron or Neuron itself ([supported models](../02-Getting-started/02-03-Unipi.md#1-install)). It reaches them through `unipitcp` (Modbus TCP), which must run already. It comes with the `@kapsle/unipi` plugin. For extensions on a serial line use [Modbus I/O](09-01-Modbus-IO.md).

## Using it

```yaml
drivers:
  PLC:
    type: onboard
    source: autogen        # which boards there are: from /etc/kapsle/autogen-onboard.yaml
apis:
  ws:
    type: ws
    drivers: [PLC]
    extensions: [{ use: public }]    # no login
```

`kapsle-unipi` writes `autogen-onboard.yaml`. Use one `onboard` instance only. A Gate has no I/O of its own.

With `public` the [WebSocket API](../04-Configuration/04-01-WS-API.md#who-may-connect) has no login: **anyone who reaches it can switch your outputs.**

## Read and switch

Save as `plc.mjs` and run `node plc.mjs`:

```js
import { createClient } from '@kapsle/client';

const client = createClient({ url: 'ws://localhost:8401/ws' });
client.onState(async (state) => {
  if (state !== 'open') return;
  await new Promise((done) => setTimeout(done, 3000));                    // the first scan
  console.log(await client.get('PLC:1.unipi.di.01'));                     // { value: true, counter: 1, polled: … }
  await client.set('PLC:1.unipi.do.01', { mode: 'bool', value: true });   // digital output on
  await client.set('PLC:2.unipi.ro.01', true);                            // relay on
  await client.set('PLC:2.unipi.ao.01', { mode: 'voltage10', value: 5 }); // 5 V
  await client.set('PLC:2.unipi.ai.01.inputMode', { mode: 'voltage10' }); // what the input measures
  await new Promise((done) => setTimeout(done, 3000));
  console.log(await client.get('PLC:2.unipi.ai.01'));                     // { value: { mode: 'voltage10', value: … }, polled: … }
  client.close();
});
```

An address is `<instance>:<section>.<kind>.<channel>`. Which channels you have depends on the model:

| `kind` | What it is |
|---|---|
| `unipi.di` | digital input with a counter; `.debounce` (ms), `.directSwitch` |
| `unipi.do` | digital output, on/off or PWM |
| `unipi.ro` | relay |
| `unipi.led` | user LED |
| `unipi.ai`, `unipi.ao` | analog input and output |
| `unipi.sectionWatchdog` | watchdog of a section: `.enabled`, `.timeoutMs` |
| `unipi.info` | firmware and serial number of a board, like `.firmwareVersion` |

## Without autogen

List the boards yourself, for example to reach `unipitcp` of another controller:

```yaml
drivers:
  PLC:
    type: onboard
    source: manual
    transport: { kind: modbus-tcp, host: 127.0.0.1, port: 502 }
    devices:                                                  # unit = section
      - { unit: 1, definition: modbus/unipi/brain-s107 }
      - { unit: 2, definition: modbus/unipi/board-4di5ro4ai4ao }
```

| `definition` | Board |
|---|---|
| `modbus/unipi/brain-s107` | section 1: 4 DI, 4 DO, 1 AI, 1 AO |
| `modbus/unipi/brain-s207` | section 1 of a Patron, not of a Neuron: 8 DI, 8 relays |
| `modbus/unipi/board-16di14ro` | 16 DI, 14 relays |
| `modbus/unipi/board-4di5ro4ai4ao` | 4 DI, 5 relays, 4 AI, 4 AO |

To read more or less often, add `rates: { fast: 100, medium: 500, slow: 5000 }` (milliseconds, these are the defaults). It works with `autogen` too.

## When it does not work

| You see | What to do |
|---|---|
| `not-ready`, the log names `autogen-onboard.yaml` | the file is missing or faulty: [run `autogen`](../02-Getting-started/02-03-Unipi.md#2-check-the-hardware-configuration), or use `manual` |
| `get` fails with `unreachable`, the log says `the handshake failed` | check that `unipitcp` runs and that `definition` matches the board |
| `stale: true`, the address is in `PLC:$unreachable` | the board stopped answering; this is the old value |

kapsle keeps trying, and the values come back on their own.

## For plugin developers

The board definitions and `unipi.*` kinds are [plugins](../06-Plugin-development.md) of `@kapsle/unipi`, the same as for [Modbus I/O](09-01-Modbus-IO.md#for-plugin-developers).
