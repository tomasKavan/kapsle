import type { Entry } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  APPLIED,
  asked,
  body,
  bootConfig,
  candidate,
  reading,
  tempStateDir,
  view,
  type StateDir,
} from './testing/config-fixtures.js';
import { call } from './testing/main-fixtures.js';

const EXT: Entry = { type: 'acme.thing', host: 'a', password: { $secret: 'r1' } };
const WM: Entry = { type: 'acme.wm3f', host: { $secret: 'hidden' } };
const WS: Entry = { type: 'ws', drivers: ['*'] };

const CONFIG = reading({
  drivers: {
    PLC: view({ type: 'acme.thing', password: { $secret: 'static' } }, 'static'),
    EXT: view(EXT),
    wm: view(WM, 'dynamic', 'left-out'),
  },
  apis: { sws: view(WS, 'static') },
});

const ADD = { baseRevision: 41, apis: { set: { added: WS } } };

describe('the candidate', () => {
  let state: StateDir;
  beforeEach(async () => {
    state = await tempStateDir();
  });
  afterEach(() => state.remove());

  it('[03 §3.1] holds the dynamic entries as shown, left-out ones too, no static one', async () => {
    const booted = await bootConfig(CONFIG);

    body(await call(booted, 'apply', ADD));

    expect(candidate(booted)).toEqual({ drivers: { EXT, wm: WM }, apis: { added: WS } });
  });

  it('[03 §3.1] is not read from config.dynamic.yaml', async () => {
    await state.dynamic({
      revision: 41,
      drivers: { EXT: { type: 'acme.thing', password: 'plain' }, other: { type: 'acme.thing' } },
      apis: {},
    });
    const booted = await bootConfig(CONFIG, { stateDir: state.path });

    body(await call(booted, 'apply', ADD));

    expect(candidate(booted)).toEqual({ drivers: { EXT, wm: WM }, apis: { added: WS } });
  });

  it('[03 §8] an entry the reading does not show is absent after an apply of another', async () => {
    // the file has `PLC`, which the static file has too, and an entry with no `type`
    await state.dynamic({
      revision: 41,
      drivers: { PLC: { type: 'acme.thing' }, untyped: { host: 'a' }, EXT },
      apis: {},
    });
    const booted = await bootConfig(
      reading({ drivers: { PLC: view({ type: 'acme.thing' }, 'static'), EXT: view(EXT) } }),
      { stateDir: state.path },
    );

    const res = await call(booted, 'apply', ADD);

    expect(body(res)).toEqual(APPLIED);
    expect(candidate(booted)).toEqual({ drivers: { EXT }, apis: { added: WS } });
  });

  it('[03 §8] with an unparsed dynamic file the candidate is the changeset alone', async () => {
    const unparsed = reading({
      revision: 0,
      drivers: { PLC: view({ type: 'acme.thing' }, 'static') },
      issues: [{ path: ['dynamic'], code: 'rule', message: { en: 'does not parse' } }],
    });
    const booted = await bootConfig(unparsed);

    const res = await call(booted, 'apply', { ...ADD, baseRevision: 0 });

    expect(body(res)).toEqual(APPLIED);
    expect(candidate(booted)).toEqual({ drivers: {}, apis: { added: WS } });
    expect(asked(booted, 'apply')[0]?.[1]).toBe(0);
  });
});
