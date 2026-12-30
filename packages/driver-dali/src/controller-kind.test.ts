import { readFile } from 'node:fs/promises';

import { Values } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { daliControllerKind, isDaliControllerFactory } from './index.js';

const ID = 'acme.dali-x1';

const factory = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  meta: { label: { en: 'ACME DALI' } },
  config: Values.struct({}),
  ctrlKind: ID,
  acceptsTransport: ['line'],
  create: () => new Map(),
  ...over,
});

const member = (of: unknown, name: string): unknown =>
  typeof of === 'object' && of !== null ? Reflect.get(of, name) : undefined;

describe('isDaliControllerFactory', () => {
  it.each([[['line']], [['modbus']], [['line', 'modbus']]])(
    '[18 §3] accepts a factory whose ctrlKind is the id, transports %j',
    (acceptsTransport) => {
      expect(isDaliControllerFactory(factory({ acceptsTransport }), ID)).toBe(true);
    },
  );

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', ID],
    ['a number', 1],
  ])('[18 §3] refuses %s: not an object', (_name, mod) => {
    expect(isDaliControllerFactory(mod, ID)).toBe(false);
  });

  it.each(['meta', 'config', 'ctrlKind', 'acceptsTransport', 'create'])(
    '[18 §3] refuses a factory without `%s`',
    (name) => {
      expect(isDaliControllerFactory(factory({ [name]: undefined }), ID)).toBe(false);
    },
  );

  it.each<[string, Record<string, unknown>]>([
    ['`meta` that is a string', { meta: 'ACME' }],
    ['`meta` that is null', { meta: null }],
    ['`config` that is a string', { config: 'struct' }],
    ['`config` that is null', { config: null }],
    ['`ctrlKind` that is a number', { ctrlKind: 1 }],
    ['`acceptsTransport` that is a string', { acceptsTransport: 'line' }],
    ['a transport other than line or modbus', { acceptsTransport: ['line', 'tcp'] }],
    ['`create` that is no function', { create: {} }],
  ])('[18 §3] refuses %s', (_name, over) => {
    expect(isDaliControllerFactory(factory(over), ID)).toBe(false);
  });

  it('[18 §3] refuses a ctrlKind other than the id', () => {
    expect(isDaliControllerFactory(factory(), 'acme.dali-x2')).toBe(false);
  });
});

describe('the dali-controller kind', () => {
  it('[18 §3] is nestable and has a label', () => {
    expect(daliControllerKind.kind).toBe('dali-controller');
    expect(daliControllerKind.nestable).toBe(true);
    expect(daliControllerKind.meta.label).toBeDefined();
  });

  it('[18 §3] its guard returns the factory', () => {
    const mod = factory();

    expect(daliControllerKind.guard(mod, ID)).toBe(mod);
  });

  it.each<[string, unknown]>([
    ['a bad shape', {}],
    ['another ctrlKind than the id', factory({ ctrlKind: 'acme.other' })],
  ])('[18 §3] its guard throws on %s', (_name, mod) => {
    const good = factory();
    expect(daliControllerKind.guard(good, ID)).toBe(good);

    expect(() => daliControllerKind.guard(mod, ID)).toThrow(ID);
  });

  it('[18 §3] package.json defines it, naming that export', async () => {
    const json: unknown = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    );
    const defines = member(member(json, 'kapsle'), 'defines');
    const entry: unknown = Array.isArray(defines)
      ? defines.find((d: unknown) => member(d, 'kind') === 'dali-controller')
      : undefined;

    const path = String(member(entry, 'path'));
    expect(path).toMatch(/^\.\/dist\/.+\.js$/);
    // the source of the built file: tests need no build
    const source = path.replace('./dist/', './').replace(/\.js$/, '.ts');
    const loaded: unknown = await import(/* @vite-ignore */ new URL(source, import.meta.url).href);
    expect(member(loaded, String(member(entry, 'export')))).toBe(daliControllerKind);
  });
});
