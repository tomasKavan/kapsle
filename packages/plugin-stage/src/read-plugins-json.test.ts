import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readPluginsJson } from './read-plugins-json.js';
import { createStageFixture, type StageFixture } from './testing/stage-fixtures.js';

let fx: StageFixture;

beforeEach(async () => {
  fx = await createStageFixture();
});
afterEach(() => fx.dispose());

const read = () => readPluginsJson(fx.target.stateDir);
const someText: unknown = expect.stringMatching(/./);
const BROKEN = { ok: false, reason: someText };

describe('[04 §9.2] plugins.json', () => {
  it('[04 §9.2] a missing file disables nothing', async () => {
    expect(await read()).toEqual({ ok: true, disabled: [] });
  });

  it('[04 §9.2] gives the names it disables', async () => {
    await fx.writePluginsJson('{ "disabled": ["@acme/kapsle-wm3f", "x"] }');

    expect(await read()).toEqual({ ok: true, disabled: ['@acme/kapsle-wm3f', 'x'] });
  });

  it.each([
    ['is empty', ''],
    ['does not parse', '{ "disabled": ['],
    ['is a list', '["x"]'],
    ['has no `disabled`', '{}'],
    ['disables no list', '{ "disabled": "x" }'],
    ['disables something without a name', '{ "disabled": [1] }'],
  ])('[04 §9.2] a file that %s is broken, with a reason', async (_what, text) => {
    await fx.writePluginsJson(text);

    expect(await read()).toEqual(BROKEN);
  });

  it('[04 §9.2] a file that cannot be read is broken, with a reason', async () => {
    // a directory in its place: reading fails for every user, root included
    await mkdir(join(fx.pluginsDir, 'plugins.json'), { recursive: true });

    expect(await read()).toEqual(BROKEN);
  });
});
