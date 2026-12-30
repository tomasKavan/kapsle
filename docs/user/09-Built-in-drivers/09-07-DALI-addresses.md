# 09.07 — Give DALI gears an address

A gear needs a short address (0–63) before you can [control it](09-06-DALI.md). This script finds every gear without one, gives it the next number and saves it. Set up the driver as in [09.06](09-06-DALI.md), then save as `address.mjs` and run `node address.mjs`:

```js
import { createClient } from '@kapsle/client';

const client = createClient({ url: 'ws://localhost:8401/ws' });
client.onState(async (state) => {
  if (state !== 'open') return;
  const busIndex = 0;
  let addr = 0; // the first free short address

  // Start over: every gear on the bus loses its address.
  // await client.call('DALI1:commissioning.freeAllShortAddresses', { busIndex });

  // OFF to all gears, so that you see which lamp gets which address
  await client.call('DALI1:bus.0.raw.send', { addressByte: 0xff, dataByte: 0x00, sendTwice: false });

  for (;;) {
    const next = await client.call('DALI1:commissioning.discoverNextDevice', { busIndex });
    console.log(next); // { randomAddress: 66, outcome: 'found' }, at the end { outcome: 'none' }
    if (next.outcome === 'none') break;
    await client.call('DALI1:commissioning.setShortAddress', { busIndex, addr });
    await client.call('DALI1:commissioning.saveDevice', { busIndex, shortAddr: addr, label: `Gear ${addr}` });
    await client.set(`DALI1:bus.0.gear.${addr}`, { intensity: 254 }); // this lamp lights up: note where it is
    addr += 1;
  }
  client.close();
});
```

- **kapsle does not check that `addr` is free.** If gears already have addresses, start `addr` above them.
- `randomAddress` only tells two found gears apart. It is not the short address.
- A gear that already has an address is not found.
- Free addresses before you start a search. A search does not see gears freed after it began. It ends with `none`, or after 15 minutes.
- After you start over, remove the gears you saved before (`removeGear`). Otherwise the next gear with that number gets their stored settings.

## Replace a broken gear

Connect the new gear, call `discoverNextDevice` until it answers `found`, then call `setShortAddress` with the **old** address. If that gear is saved, kapsle sends it the stored `fadeTime`, `fadeRate` and `groups`.

## Methods

All are `DALI1:commissioning.<name>`.

| Method | Arguments | What it does |
|---|---|---|
| `discoverNextDevice` | `busIndex` | finds the next gear without an address |
| `setShortAddress` | `busIndex`, `addr` | gives the gear found last the address `addr` |
| `freeShortAddress` | `busIndex`, `addr` | every gear with `addr` loses it |
| `freeAllShortAddresses` | `busIndex` | every gear on the bus loses its address |

`busIndex` is `0` with a Foxtron converter.

| Error of `setShortAddress` | What to do |
|---|---|
| `no-device` | call `discoverNextDevice` first: nothing is found, the gear already has its address, or 15 minutes passed |
| `verify-failed` | the gear did not confirm the address: call `setShortAddress` again |

Other errors are the same as [for `SET`](09-06-DALI.md#when-it-does-not-work).
