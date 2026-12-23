import { join } from 'node:path';

import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import { loadDefinition } from './load-definition.js';
import type { LoaderDeps } from './loader-deps.js';

const CONFIG_DIR = '/etc/kapsle';
const ROOT = '/opt/plugins/acme';
const ID = 'modbus/acme/wm-3f';
const CUSTOM_ID = `custom/${ID}`;
const CUSTOM_PATH = join(CONFIG_DIR, 'hw_definitions', 'custom', 'modbus', 'acme', 'wm-3f.yaml');

/** A valid definition of `id`. JSON is YAML. */
function definition(id: string): string {
  return JSON.stringify({
    schema: 1,
    id,
    transport: 'modbus',
    vendor: 'acme',
    device: 'wm-3f',
    name: 'Water meter',
    handshake: 'none',
    blocks: [],
    features: [],
  });
}

function registry(id: string): FakePluginRegistry {
  return new FakePluginRegistry().add(
    'hw-definition',
    id,
    { meta: { label: { en: 'Water meter' } }, file: './hw/wm-3f.yaml' },
    { forms: {}, package: '@kapsle/driver-acme', version: '1.0.0', root: ROOT },
  );
}

/** A fake `readFile` over a set of files; any other path is missing. */
function files(content: Readonly<Record<string, string>>) {
  return vi.fn((path: string): Promise<string> => {
    const text = content[path];
    if (text !== undefined) return Promise.resolve(text);
    return Promise.reject(Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' }));
  });
}

function deps(plugins: FakePluginRegistry, readFile: LoaderDeps['readFile']): LoaderDeps {
  return { plugins, configDir: CONFIG_DIR, readFile };
}

const NOT_FOUND = { ok: false, issues: [{ path: [], code: 'rule', rule: 'hw.not-found' }] };

describe('lookup', () => {
  it('[38 §2] a `custom/` id reads the file in the config directory and asks no plugin', async () => {
    const plugins = registry(CUSTOM_ID);
    const asked = [
      vi.spyOn(plugins, 'has'),
      vi.spyOn(plugins, 'resolve'),
      vi.spyOn(plugins, 'locate'),
    ];
    const readFile = files({ [CUSTOM_PATH]: definition(CUSTOM_ID) });

    const result = await loadDefinition(CUSTOM_ID, deps(plugins, readFile));

    expect(result).toMatchObject({ ok: true, value: { id: CUSTOM_ID } });
    expect(readFile.mock.calls).toEqual([[CUSTOM_PATH]]);
    for (const spy of asked) expect(spy).not.toHaveBeenCalled();
  });

  it('[38 §2] another id asks the registry and reads `file` under the package root', async () => {
    const plugins = registry(ID);
    const path = join(ROOT, 'hw', 'wm-3f.yaml');
    const readFile = files({ [path]: definition(ID) });

    const result = await loadDefinition(ID, deps(plugins, readFile));

    expect(result).toMatchObject({ ok: true, value: { id: ID } });
    expect(plugins.loads).toEqual([['hw-definition', ID]]);
    expect(readFile.mock.calls).toEqual([[path]]);
  });

  it.each([
    'modbus/../wm-3f',
    'modbus/acme/..',
    '../acme/wm-3f',
    'custom/modbus/../wm-3f',
    'custom/../../wm-3f',
    'custom/modbus/acme/../../../secret',
  ])('[38 §2] the id `%s` with a `..` segment is rejected', async (id) => {
    const plugins = registry(id);
    const has = vi.spyOn(plugins, 'has');
    const readFile = vi.fn(() => Promise.resolve(definition(id)));

    const result = await loadDefinition(id, deps(plugins, readFile));

    expect(result.ok).toBe(false);
    expect(has).not.toHaveBeenCalled();
    expect(plugins.loads).toEqual([]);
    expect(readFile).not.toHaveBeenCalled();
  });

  it.each([
    '',
    'bacnet/acme/wm-3f',
    'modbus/Acme/wm-3f',
    'modbus/acme/wm 3f',
    'modbus/.acme/wm-3f',
    'modbus/acme/-wm',
    'modbus/acme',
    'modbus/acme/wm/3f',
    'modbus//wm-3f',
    '/modbus/acme/wm-3f',
    'custom/modbus/acme',
    'custom/custom/modbus/acme/wm-3f',
    'custom/bacnet/acme/wm-3f',
    'custom/modbus/acme/WM',
  ])('[38 §2] the malformed id `%s` is rejected', async (id) => {
    const plugins = registry(id);
    const has = vi.spyOn(plugins, 'has');
    const readFile = vi.fn(() => Promise.resolve(definition(id)));

    const result = await loadDefinition(id, deps(plugins, readFile));

    expect(result.ok).toBe(false);
    expect(has).not.toHaveBeenCalled();
    expect(plugins.loads).toEqual([]);
    expect(readFile).not.toHaveBeenCalled();
  });

  it('[38 §7] an id with no plugin is `hw.not-found`, even with a file of that name', async () => {
    const readFile = files({
      [join(CONFIG_DIR, 'hw_definitions', 'modbus', 'acme', 'wm-3f.yaml')]: definition(ID),
    });

    const result = await loadDefinition(ID, deps(new FakePluginRegistry(), readFile));

    expect(result).toMatchObject(NOT_FOUND);
    expect(readFile).not.toHaveBeenCalled();
  });

  it('[38 §7] a `custom/` id with no file is `hw.not-found`, even with a plugin of that id', async () => {
    const result = await loadDefinition(CUSTOM_ID, deps(registry(CUSTOM_ID), files({})));

    expect(result).toMatchObject(NOT_FOUND);
  });

  it.each([ID, CUSTOM_ID])(
    '[38 §7] a read error other than a missing file rejects: `%s`',
    async (id) => {
      const error = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      const readFile = vi.fn(() => Promise.reject(error));

      await expect(loadDefinition(id, deps(registry(id), readFile))).rejects.toBe(error);
      expect(readFile).toHaveBeenCalledOnce();
    },
  );
});
