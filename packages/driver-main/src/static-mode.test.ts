import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { bootConfig, reading, tempStateDir, type StateDir } from './testing/config-fixtures.js';
import { call, failure } from './testing/main-fixtures.js';

const STATIC = reading({ mode: 'static', revision: 0 });
const CHANGE = { baseRevision: 0 };

describe('static mode', () => {
  let state: StateDir;
  beforeEach(async () => {
    state = await tempStateDir();
    await state.revision({ revision: 1, drivers: {}, apis: {} });
  });
  afterEach(() => state.remove());

  it.each([
    ['apply', CHANGE],
    ['rollback', { revision: 1, baseRevision: 0 }],
    ['validate', CHANGE],
    ['revisions', undefined],
    ['revision', { revision: 1 }],
  ])('[03 §8] %s is static-config, main not called', async (method, args) => {
    const booted = await bootConfig(STATIC, { stateDir: state.path });

    const res = await call(booted, method, args);

    expect(failure(res)).toBe('static-config');
    expect(booted.control.calls).toEqual([]);
  });
});
