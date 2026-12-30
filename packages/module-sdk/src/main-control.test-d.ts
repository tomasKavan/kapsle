import type { Issue, Value } from '@kapsle/client';
import { describe, expectTypeOf, it } from 'vitest';

import type {
  ApplyResult,
  ConfigReading,
  ControlSnapshot,
  DriverId,
  DynamicFile,
  Entry,
  EntryView,
  InstanceInfo,
  InstanceKey,
  MainControl,
  Placement,
  PluginSettings,
  ReloadPlan,
  ReloadProgress,
} from './index.js';

describe('MainControl: types', () => {
  it('[03 §2.2] MainControl has these members and signatures, and no other', () => {
    expectTypeOf<keyof MainControl>().toEqualTypeOf<
      'snapshot' | 'onChange' | 'validate' | 'apply' | 'restart' | 'reload' | 'restartDaemon'
    >();
    expectTypeOf<MainControl['snapshot']>().toEqualTypeOf<() => ControlSnapshot>();
    expectTypeOf<MainControl['onChange']>().toEqualTypeOf<
      (cb: (s: ControlSnapshot) => void) => void
    >();
    expectTypeOf<MainControl['validate']>().toEqualTypeOf<
      (candidate: DynamicFile) => Promise<{ issues: Issue[]; plan: ReloadPlan }>
    >();
    expectTypeOf<MainControl['apply']>().toEqualTypeOf<
      (candidate: DynamicFile, baseRevision: number) => Promise<ApplyResult>
    >();
    expectTypeOf<MainControl['restart']>().toEqualTypeOf<(key: InstanceKey) => Promise<void>>();
    expectTypeOf<MainControl['reload']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<MainControl['restartDaemon']>().toEqualTypeOf<() => Promise<void>>();
  });

  it('[03 §2.2] ControlSnapshot holds the config and instances readings, the plugin settings and the nested plugins, and may name unmoved', () => {
    expectTypeOf<ControlSnapshot>().toEqualTypeOf<{
      config: ConfigReading;
      instances: readonly InstanceInfo[];
      plugins: PluginSettings;
      nested: Readonly<Record<InstanceKey, readonly { kind: string; id: string }[]>>;
      unmoved?: readonly number[];
    }>();
    expectTypeOf<PluginSettings>().toEqualTypeOf<{
      registry: string;
      locked: boolean;
      packages?: Readonly<Record<string, string>>;
      roots: { builtin: string; system?: string };
      kapsleVersion: string;
    }>();
  });

  it('[03 §2.2] DynamicFile is a revision with drivers and apis entries', () => {
    expectTypeOf<DynamicFile>().toEqualTypeOf<{
      revision: number;
      drivers: Record<string, Entry>;
      apis: Record<string, Entry>;
    }>();
  });

  it('[03 §2.2] InstanceKey is a config path of a driver or an api', () => {
    expectTypeOf<InstanceKey>().toEqualTypeOf<`drivers.${string}` | `apis.${string}`>();
  });

  it('[03 §2.2] Entry is a head and any body of values', () => {
    expectTypeOf<Placement>().toEqualTypeOf<'worker_thread' | 'child_process'>();
    expectTypeOf<Entry['type']>().toEqualTypeOf<string>();
    expectTypeOf<Required<Pick<Entry, 'run' | 'drivers'>>>().toEqualTypeOf<{
      run: Placement;
      drivers: readonly string[];
    }>();
    expectTypeOf<Entry[string]>().toEqualTypeOf<Value>();

    const head: Entry = { type: 'kv' };
    const full: Entry = {
      type: 'ws',
      run: 'child_process',
      drivers: ['*', 'main'],
      listen: { host: '0.0.0.0', port: 443 },
      extensions: [{ use: 'inspector' }],
    };
    expectTypeOf(head).toExtend<Entry>();
    expectTypeOf(full).toExtend<Entry>();

    // `type` is required, `run` is a placement, and a function is not a value.
    expectTypeOf<{ run: 'worker_thread' }>().not.toExtend<Entry>();
    expectTypeOf<{ type: 'kv'; run: 'process' }>().not.toExtend<Entry>();
    expectTypeOf<{ type: 'kv'; body: () => void }>().not.toExtend<Entry>();
  });

  it('[03 §2.2] ReloadPlan names what happens to each instance (§2.4)', () => {
    expectTypeOf<ReloadPlan>().toEqualTypeOf<
      Record<InstanceKey, 'start' | 'stop' | 'change' | 'links'>
    >();
  });

  it('[03 §2.2] ApplyResult is applied with a plan, or invalid with issues (§2.4)', () => {
    expectTypeOf<ApplyResult>().toEqualTypeOf<
      | { outcome: 'applied'; revision: number; plan: ReloadPlan }
      | { outcome: 'invalid'; issues: readonly Issue[] }
    >();
  });

  it('[03 §2.3] ConfigReading is the config reading', () => {
    expectTypeOf<ConfigReading>().toEqualTypeOf<{
      mode: 'static' | 'dynamic';
      revision: number;
      drivers: Record<string, EntryView>;
      apis: Record<string, EntryView>;
      issues: readonly Issue[];
      reload?: ReloadProgress;
    }>();
  });

  it('[03 §2.3] EntryView is an entry with its source and state', () => {
    expectTypeOf<EntryView>().toEqualTypeOf<{
      source: 'static' | 'dynamic';
      state: 'active' | 'left-out';
      entry: Entry;
    }>();
  });

  it('[03 §2.3] InstanceInfo is one instance of the instances reading', () => {
    expectTypeOf<InstanceInfo>().toEqualTypeOf<{
      key: InstanceKey;
      id: string;
      kind: 'driver' | 'api';
      type: string;
      source: 'static' | 'dynamic' | 'builtin';
      placement: Placement;
      state: 'not-started' | 'running' | 'stopping' | 'stopped' | 'failed';
      pid?: number;
      threadId?: number;
      since: Date;
      lastError?: string;
      links: readonly DriverId[];
    }>();
  });

  it('[03 §2.3] ReloadProgress is the progress of an apply or a reload (§3.2)', () => {
    expectTypeOf<ReloadProgress>().toEqualTypeOf<{
      revision: number;
      phase: 'prepare' | 'commit' | 'done' | 'rejected';
      results: Record<InstanceKey, 'ok' | 'failed'>;
    }>();
  });
});
