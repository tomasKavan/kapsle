import type {
  ApplyResult,
  ConfigReading,
  ControlSnapshot,
  DynamicFile,
  PluginSettings,
} from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { FakeMainControl } from './fake-main-control.js';
import { instanceInfo, settle } from './main-fixtures.js';

const CONFIG: ConfigReading = { mode: 'static', revision: 0, drivers: {}, apis: {}, issues: [] };

const PLUGINS: PluginSettings = {
  registry: 'https://registry.example/',
  locked: true,
  roots: { builtin: '/builtin', system: '/system' },
  kapsleVersion: '1.4.0',
};

const INITIAL: ControlSnapshot = {
  config: CONFIG,
  instances: [instanceInfo('drivers.EXT')],
  plugins: PLUGINS,
  nested: { 'drivers.EXT': [{ kind: 'fixture-part', id: 'acme.part' }] },
};

const FILE: DynamicFile = { revision: 1, drivers: {}, apis: {} };

const APPLIED: ApplyResult = { outcome: 'applied', revision: 2, plan: { 'apis.ws': 'start' } };

describe('FakeMainControl', () => {
  it('[03 §8.1] snapshot() gives the initial values', () => {
    expect(new FakeMainControl(INITIAL).snapshot()).toEqual(INITIAL);
  });

  it('[03 §8.1] set patches the snapshot and fires onChange', () => {
    const control = new FakeMainControl(INITIAL);
    const seen: ControlSnapshot[] = [];
    control.onChange((snapshot) => seen.push(snapshot));

    control.set({ instances: [] });

    expect(control.snapshot()).toEqual({ ...INITIAL, instances: [] });
    expect(seen).toEqual([{ ...INITIAL, instances: [] }]);
    expect(control.calls).toEqual([]);
  });

  it('[03 §8.1] without initial values `nested` is empty and there is a `kapsleVersion`', () => {
    const { nested, plugins } = new FakeMainControl().snapshot();

    expect(nested).toEqual({});
    expect(plugins.kapsleVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it.each<[string, Partial<ControlSnapshot>]>([
    ['nested', { nested: { 'apis.ws': [{ kind: 'ws-extension', id: 'auth' }] } }],
    ['plugins', { plugins: { ...PLUGINS, kapsleVersion: '1.5.0' } }],
  ])('[03 §8.1] set patches `%s` alone and fires onChange', (_, patch) => {
    const control = new FakeMainControl(INITIAL);
    const seen: ControlSnapshot[] = [];
    control.onChange((snapshot) => seen.push(snapshot));

    control.set(patch);

    expect(control.snapshot()).toEqual({ ...INITIAL, ...patch });
    expect(seen).toEqual([{ ...INITIAL, ...patch }]);
  });

  it('[03 §8.1] restart, reload and restartDaemon resolve and are in calls', async () => {
    const control = new FakeMainControl();

    await control.restart('drivers.EXT');
    await control.reload();
    await control.restartDaemon();

    expect(control.calls).toEqual([
      { method: 'restart', args: ['drivers.EXT'] },
      { method: 'reload', args: [] },
      { method: 'restartDaemon', args: [] },
    ]);
  });

  it('[03 §8.1] onValidate replies with a value or a function; the call is logged', async () => {
    const control = new FakeMainControl();
    const value = { issues: [], plan: {} };

    control.onValidate(value);
    expect(await control.validate(FILE)).toEqual(value);

    control.onValidate((candidate) => ({
      issues: [],
      plan: { 'drivers.EXT': candidate.revision === 1 ? 'change' : 'stop' },
    }));
    expect(await control.validate(FILE)).toEqual({ issues: [], plan: { 'drivers.EXT': 'change' } });
    expect(control.calls).toEqual([
      { method: 'validate', args: [FILE] },
      { method: 'validate', args: [FILE] },
    ]);
  });

  it('[03 §8.1] onApply replies with a value or a function; the call is logged', async () => {
    const control = new FakeMainControl();

    control.onApply(APPLIED);
    expect(await control.apply(FILE, 1)).toEqual(APPLIED);

    control.onApply((candidate, baseRevision) => ({
      outcome: 'applied',
      revision: candidate.revision + baseRevision,
      plan: {},
    }));
    expect(await control.apply(FILE, 4)).toEqual({ outcome: 'applied', revision: 5, plan: {} });
    expect(control.calls).toEqual([
      { method: 'apply', args: [FILE, 1] },
      { method: 'apply', args: [FILE, 4] },
    ]);
  });

  it('[03 §8.1] a pending promise of onApply is an apply that is running', async () => {
    const control = new FakeMainControl();
    let release: (result: ApplyResult) => void = () => undefined;
    const running = new Promise<ApplyResult>((resolve) => {
      release = resolve;
    });
    control.onApply(() => running);
    const answers: ApplyResult[] = [];

    const applied = control.apply(FILE, 1).then((result) => answers.push(result));
    await settle();

    expect(answers).toEqual([]);
    expect(control.calls).toEqual([{ method: 'apply', args: [FILE, 1] }]);
    release(APPLIED);
    await applied;
    expect(answers).toEqual([APPLIED]);
  });

  it('[03 §8.1] validate and apply with no reply set throw', async () => {
    const control = new FakeMainControl();

    await expect(async () => control.validate(FILE)).rejects.toThrow();
    await expect(async () => control.apply(FILE, 0)).rejects.toThrow();
  });
});
