import type { WireResponse } from '@kapsle/client';
import { driverId } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { handMade, house, relayRig } from './testing/relay-fixtures.js';
import { events, mark, respawn, send, subscribe, vaults } from './testing/subscription-fixtures.js';

const links = z.array(z.strictObject({ driver: z.string(), up: z.boolean() }));

/** The list a value of `$links` holds, by driver. */
const sorted = (value: unknown) =>
  links.parse(value).sort((a, b) => a.driver.localeCompare(b.driver));

function listed(res: WireResponse) {
  if (!res.ok) throw new Error(`refused: ${res.error.kind}`);
  return sorted(res.body);
}

describe('$links', () => {
  it('[33 §4] GET $links lists driver and up; SET and CALL are unknown-address', async () => {
    const r = relayRig({ d1: house(), d2: house() });
    const client = await r.open();

    expect(listed(await send(r, client, 'GET', '$links'))).toEqual([
      { driver: 'd1', up: true },
      { driver: 'd2', up: true },
    ]);
    for (const method of ['SET', 'CALL'] as const) {
      await expect(send(r, client, method, '$links', { payload: [] })).resolves.toMatchObject({
        ok: false,
        error: { kind: 'unknown-address' },
      });
    }
  });

  it('[33 §13] no kv, private link or driver outside driver-kit; a private link in drivers: is there', async () => {
    const r = relayRig({ d1: house(), kv: house(), auth: house(), handmade: handMade });
    r.messaging.privateLinks(driverId('auth'));
    const client = await r.open();

    expect(listed(await send(r, client, 'GET', '$links'))).toEqual([{ driver: 'd1', up: true }]);

    // `main` marks a link private only when `drivers:` does not hold it (05 §4)
    r.messaging.privateLinks();
    await r.settle();

    expect(listed(await send(r, client, 'GET', '$links'))).toEqual([
      { driver: 'auth', up: true },
      { driver: 'd1', up: true },
    ]);
  });

  it('[33 §4] SUBSCRIBE: the list without seq, then each link change with a rising seq', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();

    await subscribe(r, client, '$links');
    expect(events(client)).toEqual([{ address: '$links', value: [{ driver: 'd1', up: true }] }]);
    const from = mark(client);

    r.messaging.linkDown(driverId('d1'));
    await r.settle();
    r.messaging.linkUp(driverId('d1'));
    await r.settle();

    const got = events(client, from);
    expect(got.map(({ value }) => value)).toEqual([
      [{ driver: 'd1', up: false }],
      [{ driver: 'd1', up: true }],
    ]);
    const [down, up] = got.map(({ seq }) => seq ?? Number.NaN);
    expect(up).toBeGreaterThan(down ?? Number.NaN);
  });

  it("[33 §4] a driver down since the api's start is listed as down", async () => {
    const r = relayRig({ d1: house(), d2: { ...house(), down: true } });
    const client = await r.open();

    expect(listed(await send(r, client, 'GET', '$links'))).toEqual([
      { driver: 'd1', up: true },
      { driver: 'd2', up: false },
    ]);
  });

  it('[33 §4] a driver back as driver-kit after it was ignored: subscribers get the new list', async () => {
    const r = relayRig({ d1: house(), d2: handMade });
    const client = await r.open();
    await subscribe(r, client, '$links');
    r.messaging.linkDown(driverId('d2'));
    await r.settle();
    const from = mark(client);

    respawn(r.messaging, 'd2', vaults({ r1: 1 }));
    await r.settle();

    const last = events(client, from).at(-1);
    expect(last?.seq).toBeDefined();
    expect(sorted(last?.value)).toEqual([
      { driver: 'd1', up: true },
      { driver: 'd2', up: true },
    ]);
  });
});
