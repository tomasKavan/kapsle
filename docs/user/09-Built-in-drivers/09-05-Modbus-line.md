# 09.05 — Read and write Modbus registers

The `modbus-kit` driver gives you one Modbus line as it is: coils and registers by number. Use it for a device that has no driver of its own.

## Using it

A Modbus TCP device or gateway:

```yaml
drivers:
  LINE1:
    type: modbus-kit
    transport: { kind: modbus-tcp, host: 192.168.1.50, port: 502 }
apis:
  ws:
    type: ws
    drivers: [LINE1]
    extensions: [{ use: public }]    # no login
```

A serial line (RS-485):

```yaml
drivers:
  LINE1:
    type: modbus-kit
    transport: { kind: modbus-rtu, path: /dev/ttyUSB0, baudRate: 19200 }
```

An instance with a serial port runs in its own process by itself, as with `run: child_process`. `run: worker_thread` here is an error, ``A serial line needs `run: child_process` ``: in the static config kapsle does not start, in the [dynamic config](../04-Configuration/04-02-Dynamic-config.md) only `LINE1` is left out.

With `public` the [WebSocket API](../04-Configuration/04-01-WS-API.md#who-may-connect) has no login: **anyone who reaches it can write to your devices.**

Save as `line.mjs` and run `node line.mjs`:

```js
import { createClient } from '@kapsle/client';

const client = createClient({ url: 'ws://localhost:8401/ws' });
client.onState(async (state) => {
  if (state !== 'open') return;
  const at = { unitId: 3, address: 100 };
  console.log(await client.call('LINE1:raw.readHoldingRegisters', { ...at, count: 2 }));  // [ 11, 22 ]
  console.log(await client.call('LINE1:raw.writeSingleRegister', { ...at, value: 44 }));  // 44
  client.close();
});
```

Each method is a `CALL` on `LINE1:raw.<method>`. All except `health` need `unitId` (0–255) and `address`:

| Method | Also send | Answer |
|---|---|---|
| `readCoils`, `readDiscreteInputs` | `count` (1–2000) | list of `true`/`false` |
| `readHoldingRegisters`, `readInputRegisters` | `count` (1–125) | list of numbers |
| `writeSingleCoil`, `writeSingleRegister` | `value` | the written value |
| `writeMultipleCoils` | `values` (1–1968) | `null` |
| `writeMultipleRegisters` | `values` (1–123) | `null` |
| `updateRegister` | `mask`, `value` | the written value; only the bits in `mask` change |

- `address` starts at 0: holding register 40101 of a manual is usually `address: 100`.
- A register is a number from 0 to 65535. Signs, 32-bit values and word order are up to you.

## Check a device

```text
CALL LINE1:raw.health { "unitId": 3 }  → { "state": "online", "consecutiveFailures": 0, "lastSuccessAt": 1798460442 }
CALL LINE1:raw.health {}               → the same for the whole line
```

`state` is `unknown` (not asked yet), `online`, `degraded`, `offline` or `probing`. After 2 failures in a row a unit is `offline`: its requests fail at once, and every 5 s one is let through to try it.

| Error | What to do |
|---|---|
| `timeout` | no valid reply: check wiring, `unitId`, baud rate and parity. A write may have been done |
| `unreachable` | the unit is `offline`, or the line is not open: check the device, `path` or `host` |
| `domain-error` | the device refused; `domainErrorKind` says why, for example `illegal-data-address` |
| `bad-payload` | an argument is missing or out of range |

kapsle never repeats a failed request.

## Change the line settings

| Key in `transport` | Default |
|---|---|
| `dataBits`, `stopBits`, `parity` (serial only) | `8`, `1`, `none` |
| `timeoutMs` | TCP: 500; serial: from the baud rate and the length of the request |
| `maxFailures` | 2 |
| `probeMs` | 5000 |

Give a serial port or a TCP address to one instance only.

## For plugin developers

Your driver can use the line of a `modbus-kit` instance, so that several drivers share it. `modbus` comes from the kit of your plugin's factory:

```ts
// configure()
const line = modbus.createModbusTransport({ kind: 'modbus-relay', driverId: 'LINE1' }, ctx);
await line.open();

// later
await line.readHoldingRegisters({ unitId: 3, address: 100, count: 2 });
// { ok: true, result: [11, 22] }

// stop()
await line.close();
```

- Name `LINE1` in the `declaredLinks` of your module.
- Right after `open()`, requests answer `unreachable` until the target is checked.
- To own a line instead, pass a `modbus-tcp` or `modbus-rtu` transport. With `modbus-rtu`, return `serial:<path>` from your module's `declaredResources`: kapsle then runs your driver in `child_process`.
