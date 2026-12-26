import { apiId, millis } from '@kapsle/module-sdk';
import { FakeClock, FakeLogger, FakeMessaging } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { createWsListener } from './create-ws-listener.js';

const build = (publicUrl: string) => () =>
  createWsListener({
    apiId: apiId('ws'),
    kapsleVersion: '1.2.3',
    messaging: new FakeMessaging(new FakeClock()),
    extensions: [],
    clock: new FakeClock(millis(0)),
    log: new FakeLogger(),
    listen: { host: '127.0.0.1', port: 0 },
    publicUrl,
  });

describe('publicUrl', () => {
  it.each([
    // without a scheme, the host name is read as one and the origin is the string `null`
    'byt3.t86.cz:8401',
    'localhost:8401',
    'byt3.t86.cz',
    'ftp://byt3.t86.cz',
    'wss://byt3.t86.cz:8401',
    'file:///srv/kapsle',
  ])('[33 §10] %s is not an http(s) URL and is refused at creation', (publicUrl) => {
    expect(build(publicUrl)).toThrow();
  });

  it.each(['http://byt3.t86.cz', 'https://byt3.t86.cz:8401'])(
    '[33 §10] %s is accepted',
    (publicUrl) => {
      expect(build(publicUrl)).not.toThrow();
    },
  );
});
