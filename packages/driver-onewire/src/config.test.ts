import { readFileSync } from 'node:fs';

import { checkValue, type Issue } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { onewirePlugin } from './index.js';
import { boot, cleanUp, describePlugin, type Value } from './testing/onewire-fixtures.js';

afterEach(cleanUp);

const TRANSPORT = { kind: 'owserver', host: '127.0.0.1', port: 4304 };
const manual = (changes: Record<string, Value> = {}): Value => ({
  source: 'manual',
  transport: { ...TRANSPORT, ...changes },
});

const describeDriver = async () => describePlugin(new FakePluginRegistry());

/** What `main` finds in a body (02 §7). */
async function issuesOf(value: Value): Promise<readonly Issue[]> {
  const { config } = await describeDriver();
  return checkValue(config.schema, value, { limits: 'binding' });
}

const issue = (code: Issue['code'], ...path: Issue['path']): unknown =>
  expect.objectContaining({ code, path });

describe('configuration', () => {
  it('[16 §10] `source: autogen` with `transport:` is `unknown-field`', async () => {
    const issues = await issuesOf({ source: 'autogen', transport: TRANSPORT });

    expect(issues).toEqual([issue('unknown-field', 'transport')]);
  });

  it('[16 §10] `source: manual` without `transport:` is `required`', async () => {
    expect(await issuesOf({ source: 'manual' })).toEqual([issue('required', 'transport')]);
  });

  it('[16 §2] manual: `kind` defaults to owserver and `port` to 4304', async () => {
    const { config } = await describeDriver();

    const decoded = config.codec.decode({ source: 'manual', transport: { host: 'box' } });

    expect(decoded).toMatchObject({ transport: { kind: 'owserver', host: 'box', port: 4304 } });
  });

  it('[16 §2] `timeoutMs`, `discovery` and `scan` are accepted', async () => {
    const value = {
      source: 'manual',
      transport: { ...TRANSPORT, timeoutMs: 500 },
      discovery: { intervalMs: 1000 },
      scan: { intervalMs: 2000 },
    };

    expect(await issuesOf(value)).toEqual([]);
    expect((await describeDriver()).config.codec.decode(value)).toEqual(value);
  });

  it('[16 §2] `source: autogen` alone, and with intervals, is accepted', async () => {
    expect(await issuesOf({ source: 'autogen' })).toEqual([]);
    expect(await issuesOf({ source: 'autogen', discovery: {}, scan: {} })).toEqual([]);
  });

  it.each<[string, Value, Issue['path']]>([
    ['port 0', manual({ port: 0 }), ['transport', 'port']],
    ['another `kind`', manual({ kind: 'w1' }), ['transport', 'kind']],
    ['no `host`', { source: 'manual', transport: { port: 4304 } }, ['transport', 'host']],
    [
      'a discovery `intervalMs` of 0',
      { source: 'autogen', discovery: { intervalMs: 0 } },
      ['discovery', 'intervalMs'],
    ],
    [
      'a scan `intervalMs` of 0',
      { source: 'autogen', scan: { intervalMs: 0 } },
      ['scan', 'intervalMs'],
    ],
  ])('[16 §2] %s is rejected', async (_what, value, path) => {
    const issues = await issuesOf(value);

    expect(issues.map((found) => found.path)).toEqual([path]);
  });

  it('[16 §2] a `devices:` key is `unknown-field`', async () => {
    const issues = await issuesOf({ source: 'autogen', devices: {} });

    expect(issues).toEqual([issue('unknown-field', 'devices')]);
  });

  it('[16 §2] an unknown `source` is rejected', async () => {
    expect(await issuesOf({ source: 'w1' })).not.toEqual([]);
  });

  it('[16 §2] the package exports the driver plugin of `type: onewire`', async () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );

    expect(manifest).toHaveProperty(
      ['kapsle', 'contributes'],
      expect.arrayContaining([
        expect.objectContaining({ kind: 'driver', id: 'onewire', export: 'onewirePlugin' }),
      ]),
    );
    const descriptor = await describePlugin(new FakePluginRegistry(), onewirePlugin);
    expect(descriptor).toHaveProperty('createInstance');
  });

  it('[16 §5] the package contributes the `device` of `discover`', () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    );

    expect(manifest).toHaveProperty(
      ['kapsle', 'contributes'],
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'device',
          id: 'onewire.discover',
          export: 'discoverDevice',
        }),
      ]),
    );
  });

  it('[16 §2] manual: `host` and `port` reach the `owserver` factory', async () => {
    const built = await boot();

    expect(built.endpoints).toEqual([{ host: '10.0.0.5', port: 4305 }]);
  });
});
