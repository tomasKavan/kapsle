import { describe, expect, it } from 'vitest';

import { FakeLogger } from './fake-logger.js';

describe('[07 §8.1] FakeLogger', () => {
  it('[07 §8.1] records level, msg, err and fields in call order', () => {
    const log = new FakeLogger();
    const failure = new Error('bus timeout');
    const fatal = new Error('address collision');

    log.trace('raw bytes', { unit: 1 });
    log.debug('barrier resolved');
    log.info('instance started', { instanceId: 'a' });
    log.warn('device unreachable');
    log.error('write rejected', failure, { address: 'x' });
    log.fatal('cannot continue', fatal);

    expect(log.entries).toEqual([
      { level: 'trace', msg: 'raw bytes', fields: { unit: 1 } },
      { level: 'debug', msg: 'barrier resolved', fields: {} },
      { level: 'info', msg: 'instance started', fields: { instanceId: 'a' } },
      { level: 'warn', msg: 'device unreachable', fields: {} },
      { level: 'error', msg: 'write rejected', err: failure, fields: { address: 'x' } },
      { level: 'fatal', msg: 'cannot continue', err: fatal, fields: {} },
    ]);
  });

  it('[07 §8.1] a child shares entries and merges its fields into each of its own', () => {
    const log = new FakeLogger();
    const child = log.child({ correlationId: 'c1' });
    const grandchild = child.child({ unit: 3 });
    const failure = new Error('bus timeout');

    log.info('parent');
    child.info('child', { address: 'x' });
    grandchild.error('grandchild', failure);

    const expected = [
      { level: 'info', msg: 'parent', fields: {} },
      { level: 'info', msg: 'child', fields: { correlationId: 'c1', address: 'x' } },
      { level: 'error', msg: 'grandchild', err: failure, fields: { correlationId: 'c1', unit: 3 } },
    ];
    expect(log.entries).toEqual(expected);
    expect(child.entries).toEqual(expected);
    expect(grandchild.entries).toEqual(expected);
  });
});
