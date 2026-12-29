import { afterEach, describe, expect, it, vi } from 'vitest';

import { FakeOwserver } from './testing/fake-owserver.js';
import {
  body,
  boot,
  cleanUp,
  discover,
  health,
  pass,
  refs,
  send,
  stop,
} from './testing/onewire-fixtures.js';

afterEach(cleanUp);

const THERMOMETER = '28.67C6697351FF';
const ID = '2867C6697351FF';

// On the wire a timestamp is epoch seconds (06 §2).
const since: unknown = expect.any(Number);
const detail: unknown = expect.stringContaining('10.0.0.5:4305');
const degraded = { state: 'degraded', since, detail };

describe('`owserver` down', () => {
  it('[16 §10] `discover` answers `unreachable` and `$refs` lists as before', async () => {
    const bus = new FakeOwserver().device(THERMOMETER, {});
    const built = await boot({ bus });
    await discover(built);

    bus.down();
    const res = await send(built, 'CALL', 'discover');

    expect(res).toMatchObject({ ok: false, error: { kind: 'unreachable' } });
    expect(await refs(built)).toEqual([ID]);
  });

  it('[16 §8] down at start: the driver starts and reports `degraded`', async () => {
    const bus = new FakeOwserver();
    bus.down();

    const built = await boot({ bus });

    expect(health(built).at(-1)).toEqual(degraded);
    expect(built.ctx.fatal).toEqual([]);
  });

  it('[16 §8] going down later is reported as `degraded`', async () => {
    const bus = new FakeOwserver();
    const built = await boot({ bus });

    bus.down();
    await pass(built, 60_000);

    expect(health(built).at(-1)).toEqual(degraded);
  });

  it('[16 §8] discovery keeps retrying; back up, the list fills and `$health` is `ok`', async () => {
    const bus = new FakeOwserver().device(THERMOMETER, {});
    bus.down();
    const built = await boot({ bus });
    await pass(built, 120_000);
    expect(health(built).at(-1)).toEqual(degraded);

    bus.down(false);
    await pass(built, 60_000);

    expect(await refs(built)).toEqual([ID]);
    expect(health(built).at(-1)).toMatchObject({ state: 'ok' });
  });

  it('[09 §3.16] GET `$health` answers `ok` once started, before anything failed', async () => {
    const built = await boot();

    expect(body(await send(built, 'GET', '$health'))).toEqual({ state: 'ok', since });
  });

  it('[09 §3.16] GET `$health` answers `degraded` with its detail while `owserver` is down', async () => {
    const bus = new FakeOwserver();
    bus.down();
    const built = await boot({ bus });

    expect(body(await send(built, 'GET', '$health'))).toEqual(degraded);
  });

  it('[16 §10.1] `stop` closes the client; no discovery follows', async () => {
    const bus = new FakeOwserver();
    const built = await boot({ bus });
    const close = vi.spyOn(bus, 'close');
    const dir = vi.spyOn(bus, 'dir');

    await stop(built);
    await pass(built, 300_000);

    expect(close).toHaveBeenCalledTimes(1);
    expect(dir).not.toHaveBeenCalled();
  });
});
