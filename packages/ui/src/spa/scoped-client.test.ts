import { FakeKapsleClient } from '@kapsle/client/testing';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { flush } from '../testing/spa-fixtures.js';
import { scopeClient, type ScopedClient } from './scoped-client.js';

const POWER = 'inv1:power';
const failure = new Error('no such chart');
const logged: unknown = expect.objectContaining({ level: 'error', err: failure });

interface World {
  readonly session: FakeKapsleClient;
  readonly log: FakeLogger;
  /** The clients of two modules over `session`. */
  readonly first: ScopedClient['client'];
  readonly second: ScopedClient['client'];
}

function world(): World {
  const session = new FakeKapsleClient();
  const log = new FakeLogger();
  const { client: first } = scopeClient({ session, log });
  const { client: second } = scopeClient({ session, log });
  return { session, log, first, second };
}

describe('scopeClient: callbacks that throw', () => {
  it('[34-02-03 §12] a subscriber that throws is logged, and the others of the address get the event', async () => {
    const { session, log, first, second } = world();
    const heard: unknown[] = [];
    first.subscribe(POWER, () => {
      throw failure;
    });
    first.subscribe(POWER, ({ value }) => {
      heard.push(['the same module', value]);
    });
    second.subscribe(POWER, ({ value }) => {
      heard.push(['another module', value]);
    });
    await flush();

    session.push(POWER, 4);

    expect(heard).toEqual([
      ['the same module', 4],
      ['another module', 4],
    ]);
    expect(log.entries).toEqual([logged]);
  });

  it('[34-02-03 §5] it stays subscribed and gets the next event', async () => {
    const { session, log, first } = world();
    const heard: unknown[] = [];
    first.subscribe(POWER, ({ value }) => {
      heard.push(value);
      if (value === 4) throw failure;
    });
    await flush();

    session.push(POWER, 4);
    session.push(POWER, 5);

    expect(heard).toEqual([4, 5]);
    expect(log.entries).toEqual([logged]);
    expect(session.subscriptions).toEqual([POWER]);
  });

  it('[34-02-03 §5] a listener of `onState` that throws is logged, and the others are told', () => {
    const { session, log, first, second } = world();
    const told: string[] = [];
    first.onState(() => {
      throw failure;
    });
    first.onState((state) => {
      told.push(`the same module: ${state}`);
    });
    second.onState((state) => {
      told.push(`another module: ${state}`);
    });

    session.drop();

    expect(told).toEqual(['the same module: reconnecting', 'another module: reconnecting']);
    expect(log.entries).toEqual([logged]);
  });
});
