import { describe, expect, it } from 'vitest';

import {
  isModuleDescriptor,
  Values,
  type CoreKit,
  type Infer,
  type InstanceContext,
  type ModuleDescriptor,
  type ModuleInstance,
  type Plugin,
  type PluginRegistry,
  type ValuesApi,
} from './index.js';

// The example module of 02 §6, without `driverKit`.
function exampleConfig(values: ValuesApi) {
  return values.struct({
    transport: values.struct({
      host: values.string({ label: 'Host' }),
      port: values.uint16({ label: 'Port', min: 1, default: 502 }),
    }),
    scanMs: values.uint32({ label: 'Scan period', unit: 'ms', min: 10, default: 100 }),
  });
}
type ExampleConfig = Infer<ReturnType<typeof exampleConfig>>;

class ExampleDriver implements ModuleInstance<ExampleConfig> {
  constructor(readonly ctx: InstanceContext) {}
  configure(): Promise<void> {
    return Promise.resolve();
  }
  start(): Promise<void> {
    return Promise.resolve();
  }
  drain(): Promise<void> {
    return Promise.resolve();
  }
  stop(): Promise<void> {
    return Promise.resolve();
  }
}

const example: Plugin<ModuleDescriptor<ExampleConfig>> = ({ Values }) => ({
  meta: { label: { en: 'Example' } },
  config: exampleConfig(Values),
  isConfigEqual: (a, b) => a.scanMs === b.scanMs,
  createInstance: (ctx) => new ExampleDriver(ctx),
});

/** The factory never asks the registry, so every member throws. */
const unused = (): never => {
  throw new Error('the example module does not use the registry');
};
const plugins: PluginRegistry = {
  has: unused,
  list: unused,
  resolve: unused,
  describe: unused,
  locate: unused,
};
const kit: CoreKit = { Values, plugins };

/** A shape the guard accepts; each case below breaks one part of it. */
const config = Values.struct({ name: Values.string() });
const valid = {
  meta: { label: { en: 'Example' } },
  config,
  isConfigEqual: () => true,
  createInstance: () => undefined,
};

function without(key: keyof typeof valid): Record<string, unknown> {
  return Object.fromEntries(Object.entries(valid).filter(([name]) => name !== key));
}

describe('isModuleDescriptor', () => {
  it('[02 §6] the example module passes the guard', async () => {
    expect(isModuleDescriptor(await example(kit))).toBe(true);
  });

  it('[02 §6] is duck-typed: a class instance with extra members passes', () => {
    class Descriptor {
      readonly meta = valid.meta;
      readonly config = config;
      readonly extra = 'ignored';
      isConfigEqual(): boolean {
        return true;
      }
      createInstance(): undefined {
        return undefined;
      }
    }

    expect(isModuleDescriptor(new Descriptor())).toBe(true);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a number', 1],
    ['a string', 'module'],
    ['a function that has every member', Object.assign(() => undefined, valid)],
  ])('[02 §6] rejects %s', (_name, x) => {
    expect(isModuleDescriptor(x)).toBe(false);
  });

  it.each([
    ['meta', without('meta')],
    ['meta.label', { ...valid, meta: {} }],
    ['meta.label, `meta` being null', { ...valid, meta: null }],
  ])('[02 §10.3] rejects an export without %s', (_name, x) => {
    expect(isModuleDescriptor(x)).toBe(false);
  });

  it.each([
    ['config', without('config')],
    ['config, `config` being null', { ...valid, config: null }],
    ['config.codec', { ...valid, config: { schema: config.schema } }],
    ['config.codec.decode', { ...valid, config: { schema: config.schema, codec: {} } }],
    [
      'config.codec.decode as a function',
      { ...valid, config: { schema: config.schema, codec: { decode: 'decode' } } },
    ],
  ])('[02 §10.3] rejects an export without %s', (_name, x) => {
    expect(isModuleDescriptor(x)).toBe(false);
  });

  it.each([
    ['config.schema', { ...valid, config: { codec: config.codec } }],
    ['config.schema as an object', { ...valid, config: { codec: config.codec, schema: 'struct' } }],
  ])('[02 §10.3] rejects an export without %s', (_name, x) => {
    expect(isModuleDescriptor(x)).toBe(false);
  });

  it.each(['isConfigEqual', 'createInstance'] as const)('[02 §6] rejects a missing %s', (key) => {
    expect(isModuleDescriptor(without(key))).toBe(false);
  });

  it.each(['isConfigEqual', 'createInstance'] as const)(
    '[02 §6] rejects %s that is not a function',
    (key) => {
      expect(isModuleDescriptor({ ...valid, [key]: true })).toBe(false);
    },
  );
});
