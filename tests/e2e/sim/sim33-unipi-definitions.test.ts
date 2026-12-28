import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { createDriverKit } from '@kapsle/driver-kit';
import {
  hwDefinitionKind,
  loadDefinition,
  type resolveDefinition,
  type HwDefinitionPlugin,
  type ResolvedDefinition,
  type ResolvedNode,
  type UnresolvedDefinition,
} from '@kapsle/hw-definitions';
import { binderKind, createHwModbusKit, handshakeKind } from '@kapsle/modbus-kit';
import {
  address,
  createKit,
  driverId,
  millis,
  tail,
  type DevicePlugin,
  type DeviceType,
  type Method,
  type Value,
} from '@kapsle/module-sdk';
import { fakeContext } from '@kapsle/module-sdk/testing';
import * as unipi from '@kapsle/unipi';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { startModbusEngine } from '../harness/modbus-kit.js';

const config = makeConfig({
  id: 'unipi-definitions',
  title: 'every shipped `@kapsle/unipi` definition against the vendor maps',
  description:
    'Each channel is read and written over `modbus-kit` at the address the map gives (38 §7)',
});

/**
 * The board code of each section of each Patron map, in section order (research/21). A definition
 * is checked on every section that has one of its `identifies.boardCodes`.
 */
const PATRONS: Readonly<Record<string, readonly string[]>> = {
  S107: ['00'],
  S117: ['00'],
  S167: ['00'],
  S207: ['01'],
  M207: ['00', '08'],
  M267: ['00', '08'],
  M527: ['00', '13'],
  M567: ['00', '13'],
  L207: ['00', '08', '08'],
  L527: ['00', '13', '08'],
};

const SECTIONS = Object.entries(PATRONS).flatMap(([model, codes]) =>
  codes.map((code, i) => ({ map: `patron/Patron_${model}`, section: i + 1, code })),
);

type Section = (typeof SECTIONS)[number];

/** The `Content` of the vendor map for one leaf of a channel; `s` section, `n` channel. */
type Name = (s: number, n: number) => string;

const of =
  (text: string): Name =>
  (s, n) =>
    `${text} ${String(s)}.${String(n)}`;
const fixed =
  (text: string): Name =>
  () =>
    text;

/** The maps name the analog rows of section 1 and of sections 2 and 3 differently. */
const AI_MODE: Name = (s, n) =>
  of(`Analog Input Configuration(${s === 1 ? 'U/I' : 'U/I/R'})`)(s, n);
const AI_VALUE: Name = (s, n) => of(`Analog Input ${s === 1 ? 'value' : 'Value'}`)(s, n);
const AO_MODE = of('Analog Output Configuration(U/I/R-measure)');
const AO_VALUE: Name = (s, n) =>
  s === 1
    ? of('Analog Output value')(s, n)
    : `${of('Analog Output Value')(s, n)} (0..4000 ~ 0..10V)`;
const MWD_STATUS = 'Section MasterWatchDog (MWD) Status';
const MWD_TIMEOUT = 'Section MasterWatchDog (MWD) Timeout (in 1ms)';
const MWD_SAVE = 'Save current configuration and use on startup';
const MWD_RESET = 'Reset section MCU';

/** Leaf path of a channel → map name. A leaf that is not here fails the check. */
const NAMES: Readonly<Record<string, Readonly<Record<string, Name>>>> = {
  'unipi.di': {
    '@.value': of('Digital Input'),
    '@.counter': of('Counter of Digital Input'),
    debounce: of('Debounce time (in 100us) for DI'),
    'directSwitch.enable': of('Enable DirectSwitch on DI'),
    'directSwitch.polarity': of('Invert DirectSwitch Polarity on DI'),
    'directSwitch.toggle': of('Enable DirectSwitch Toggle on DI'),
  },
  'unipi.do': {
    '@.bool.value': of('Digital Output'),
    '@.pwm.value': of('PWM Duty Cycle of DO'),
  },
  'unipi.ro': { '@': of('Relay Output') },
  'unipi.led': { '@': of('User LED') },
  'unipi.ai': {
    '@.value.mode': AI_MODE,
    '@.value.voltage10.value': AI_VALUE,
    '@.value.voltage2_5.value': AI_VALUE,
    '@.value.current20.value': AI_VALUE,
    '@.value.resistance3w.value': AI_VALUE,
    '@.value.resistance2w.value': AI_VALUE,
    'inputMode.mode': AI_MODE,
  },
  'unipi.ao': {
    '@.mode': AO_MODE,
    // A fixed mode has no `mode` register.
    '@.value': AO_VALUE,
    '@.voltage10.value': AO_VALUE,
    '@.current20.value': AO_VALUE,
  },
  'unipi.sectionWatchdog': {
    enabled: fixed(MWD_STATUS),
    'rebootDetected.value': fixed(MWD_STATUS),
    timeoutMs: fixed(MWD_TIMEOUT),
    saveConfig: fixed(MWD_SAVE),
    reset: fixed(MWD_RESET),
  },
  'unipi.pwmOpt': {
    prescaler: fixed('Section PWM prescaler'),
    cycle: fixed('Section PWM cycle length'),
  },
  'unipi.info': {
    'firmwareVersion.value': fixed('Firmware Version'),
    'firmwareId.value': fixed('Firmware ID'),
    'hardwareId.value': fixed('Hardware ID'),
    'serial.value': fixed('PCB Serial Number'),
    'vref.value': fixed('VRef of MCU'),
  },
  'unipi.storage': {
    'eraseCyclesPct.value': fixed('Storage - Erase cycles used [%]'),
    'goodBlocksPct.value': fixed('Storage - Good blocks [%]'),
  },
};

interface Manifest {
  readonly name: string;
  readonly kapsle: {
    readonly contributes: readonly {
      readonly kind: string;
      readonly id: string;
      readonly export: string;
    }[];
  };
}

const PACKAGE = new URL('../../../packages/unipi/', import.meta.url);
const isManifest = (value: unknown): value is Manifest =>
  typeof value === 'object' && value !== null && 'kapsle' in value;

function readManifest(): Manifest {
  const json: unknown = JSON.parse(readFileSync(new URL('package.json', PACKAGE), 'utf8'));
  if (!isManifest(json)) throw new Error('not the manifest');
  return json;
}

const MANIFEST = readManifest();
const contributed = (kind: string) => MANIFEST.kapsle.contributes.filter((c) => c.kind === kind);
const exportsByName: Readonly<Record<string, unknown>> = unipi;

type Fields =
  Parameters<typeof resolveDefinition>[1] extends ReadonlyMap<string, DeviceType<infer F>>
    ? F
    : never;

/** An export of the package, which a manifest entry names, as a factory of type `T`. */
const isDefinitionFactory = (value: unknown): value is HwDefinitionPlugin =>
  typeof value === 'function';
const isDeviceFactory = (value: unknown): value is DevicePlugin<Fields> =>
  typeof value === 'function';

function factoryOf<T>(name: string, is: (value: unknown) => value is T): T {
  const found = exportsByName[name];
  if (!is(found)) throw new Error(`no factory ${name}`);
  return found;
}

/** Every definition of the manifest, loaded as a driver loads it. */
async function shipped(): Promise<readonly UnresolvedDefinition[]> {
  const { plugins } = fakeContext();
  for (const c of contributed('hw-definition')) {
    const factory = factoryOf(c.export, isDefinitionFactory);
    const plugin = await factory(createKit('hw-definition', { definition: hwDefinitionKind }));
    plugins.add('hw-definition', c.id, plugin, {
      forms: {},
      package: MANIFEST.name,
      version: '0.0.0',
      root: fileURLToPath(PACKAGE),
    });
  }
  const definitions = await Promise.all(
    contributed('hw-definition').map(async ({ id }) => {
      const loaded = await loadDefinition(id, {
        plugins,
        configDir: '/nowhere',
        readFile: (path) => readFile(path, 'utf8'),
      });
      if (!loaded.ok) throw new Error(`${id}: ${JSON.stringify(loaded.issues)}`);
      return loaded.value;
    }),
  );
  expect(definitions.length).toBeGreaterThan(0);
  return definitions;
}

const sectionsOf = (def: UnresolvedDefinition): readonly Section[] =>
  SECTIONS.filter(({ code }) => def.identifies.boardCodes?.includes(code));

/** Every definition on every map section it is for. */
async function cases(): Promise<readonly { def: UnresolvedDefinition; at: Section }[]> {
  return (await shipped()).flatMap((def) => {
    const sections = sectionsOf(def);
    expect(sections.length, `${def.id} has no map`).toBeGreaterThan(0);
    return sections.map((at) => ({ def, at }));
  });
}

/** The real engine over a sim of one map section, and a kit with the plugins of the manifest. */
async function start(def: UnresolvedDefinition, { map, section }: Section) {
  const { sim, transport, clock, close } = await startModbusEngine('tcp', { timeoutMs: 2000 }, {}, [
    { id: section, map, section },
  ]);
  onTestFinished(() => close());

  const ctx = fakeContext();
  const { log, plugins, calendar } = ctx;
  for (const c of contributed('device')) {
    const factory = factoryOf(c.export, isDeviceFactory);
    plugins.add('device', c.id, await factory(createKit('device')));
  }
  const binder = await unipi.unipiSectionWatchdogBinder(
    createKit('modbus-binder', { definition: binderKind }),
  );
  plugins.add('modbus-binder', binder.kind, binder);
  const handshake = await unipi.unipiHandshake(
    createKit('modbus-handshake', { definition: handshakeKind }),
  );
  plugins.add('modbus-handshake', handshake.name, handshake);
  // So that a deadline of a request means the same to the engine.
  await ctx.clock.advance(clock.now());

  const kit = createDriverKit(ctx);
  const hw = createHwModbusKit(kit, transport, { clock, calendar, log, plugins });
  const loaded = await hw.resolveDefinition(def);
  if (!loaded.ok) throw new Error(`${def.id}: ${JSON.stringify(loaded.issues)}`);
  return { sim, transport, ctx, kit, hw, resolved: loaded.value };
}

/** Leaf paths of one field, as {@link NAMES} writes them. */
function leaves(path: string, node: ResolvedNode): readonly string[] {
  const under = (members: Readonly<Record<string, ResolvedNode>>, prefix = path) =>
    Object.entries(members).flatMap(([key, member]) => leaves(`${prefix}.${key}`, member));
  switch (node.type) {
    case 'struct':
    case 'fixed':
      return under(node.members);
    case 'union':
    case 'derived': {
      const tag = node.type === 'union' ? [`${path}.mode`] : [];
      // Of a union, only the variants the channel offers: a shared member serves all others too.
      const offered =
        node.type === 'union' ? node.options.map(({ variant }) => variant) : undefined;
      const members = Object.entries(node.variants)
        .filter(([variant]) => offered?.includes(variant) ?? true)
        .flatMap(([variant, fields]) => under(fields, `${path}.${variant}`));
      return [...tag, ...members];
    }
    case 'value':
    case 'method':
      return [path];
  }
}

interface Channel {
  /** Section and channel number, for the map names. */
  readonly s: number;
  readonly n: number;
  /** The tail of the device. */
  readonly tail: string;
  readonly fields: Readonly<Record<string, ResolvedNode>>;
}

function channelsIn(def: ResolvedDefinition, section: number, kind: string): readonly Channel[] {
  return def.features
    .filter((feature) => feature.kind === kind)
    .flatMap((feature) => feature.channels)
    .map(({ nn, fields }) => ({
      s: section,
      n: nn,
      tail: `${String(section)}.${kind}.${String(nn).padStart(2, '0')}`,
      fields,
    }));
}

function nameOf(kind: string, path: string, { s, n }: Channel): string {
  const name = NAMES[kind]?.[path];
  if (name === undefined) throw new Error(`no map name for ${kind} ${path}`);
  return name(s, n);
}

/** A definition bound and scanning on one section, seen through the API and the simulator. */
async function bound(def: UnresolvedDefinition, at: Section) {
  const { sim, ctx, kit, hw, resolved } = await start(def, at);
  const rates = { fast: millis(50), medium: millis(50), slow: millis(50) };
  const binding = hw.bindDefinition(at.section, resolved, rates, { en: 'Unit' });
  onTestFinished(() => {
    binding.unbind();
  });
  kit.attach();
  binding.markReady();

  const unit = sim.unit(at.section);
  /** The names a master wrote, with what they hold after it. */
  const written = new Map<string, number | boolean>();
  unit.onWrite((name, value) => written.set(name, value));

  const request = (verb: Method, to: string, payload?: Value) =>
    ctx.messaging.request({
      address: address(driverId('self'), tail(to)),
      method: verb,
      ...(payload === undefined ? {} : { payload }),
    });
  const where = `${def.id} on ${at.map}`;
  /** Waits until a `GET` answers `wanted`: a value set in the sim arrives with a scan. */
  const get = (to: string, wanted: unknown) =>
    vi.waitFor(
      async () => {
        const res = await request('GET', to);
        expect(res.ok ? { body: res.body } : res.error, `${where}: GET ${to}`).toMatchObject({
          body: wanted,
        });
      },
      { timeout: 3000 },
    );
  const set = async (verb: 'SET' | 'CALL', to: string, payload?: Value) => {
    const res = await request(verb, to, payload);
    expect(res.ok ? 'ok' : res.error, `${where}: ${verb} ${to}`).toBe('ok');
  };
  const channels = (kind: string) => channelsIn(resolved, at.section, kind);
  return { unit, written, where, request, get, set, channels };
}

type World = Awaited<ReturnType<typeof bound>>;

/**
 * Runs `body` on every definition and map section that has a channel of `kind`, at once. At least
 * one has.
 */
async function eachWith(
  kind: string,
  body: (world: World, channels: readonly Channel[]) => Promise<void>,
): Promise<void> {
  const all = await cases();
  const counts = await Promise.all(
    all.map(async ({ def, at }) => {
      if (!def.features.some((feature) => feature.kind === kind)) return 0;
      const world = await bound(def, at);
      const channels = world.channels(kind);
      await body(world, channels);
      return channels.length;
    }),
  );
  expect(
    counts.reduce((sum, count) => sum + count, 0),
    `no ${kind}`,
  ).toBeGreaterThan(0);
}

/** Channels 1–16 differ in these bits, and none is off in all: a swapped address shows. */
const PATTERNS = [0, 1, 2, 3, 4];
const bitOf = (n: number, pattern: number): boolean => ((n >> pattern) & 1) === 1;

/** Each `SET` of one channel changes its name in the map and no other channel's. */
async function writesBools(
  { unit, set }: World,
  channels: readonly Channel[],
  kind: string,
  path: string,
  payload: (on: boolean) => Value,
): Promise<void> {
  const names = channels.map((channel) => nameOf(kind, path, channel));
  for (const name of names) unit.set(name, false);
  for (const [i, channel] of channels.entries()) {
    await set('SET', channel.tail, payload(true));
    expect(names.map((name) => unit.get(name))).toEqual(names.map((_, j) => i === j));
    await set('SET', channel.tail, payload(false));
    expect(names.map((name) => unit.get(name))).toEqual(names.map(() => false));
  }
}

const TIMEOUT = 30_000;

e2e(config, (test) => {
  test('[38 §2] every section of every Patron map is covered by exactly one definition', async () => {
    const definitions = await shipped();

    for (const at of SECTIONS) {
      const covering = definitions.filter((def) => sectionsOf(def).includes(at));
      expect(covering, `${at.map} section ${String(at.section)}`).toHaveLength(1);
    }
  });

  test(
    '[12 §10] the handshake of each definition passes on each of its maps',
    { timeout: TIMEOUT },
    async () => {
      for (const { def, at } of await cases()) {
        const { sim, hw } = await start(def, at);
        const { hardwareId } = def.identifies;
        if (hardwareId !== undefined) sim.unit(at.section).set('Hardware ID', hardwareId);

        const result = await hw.handshake(at.section, def);

        expect(result, `${def.id} on ${at.map}`).toMatchObject({ ok: true });
      }
    },
  );

  test(
    '[38 §3.2] every block reads with no Modbus exception on each of its maps',
    { timeout: TIMEOUT },
    async () => {
      for (const { def, at } of await cases()) {
        const { transport, resolved } = await start(def, at);
        expect(resolved.blocks.length).toBeGreaterThan(0);

        for (const { id, type, start: from, count } of resolved.blocks) {
          const args = { unitId: at.section, address: from, count };
          const read = {
            holdingReg: () => transport.readHoldingRegisters(args),
            inputReg: () => transport.readInputRegisters(args),
            coil: () => transport.readCoils(args),
            discreteInput: () => transport.readDiscreteInputs(args),
          }[type];
          expect(await read(), `${def.id} on ${at.map}: block ${id}`).toMatchObject({ ok: true });
        }
      }
    },
  );

  test(
    '[38 §4] every channel and field of each definition has a name in its maps',
    { timeout: TIMEOUT },
    async () => {
      for (const { def, at } of await cases()) {
        const { sim, resolved } = await start(def, at);
        const unit = sim.unit(at.section);

        for (const { kind } of resolved.features) {
          for (const channel of channelsIn(resolved, at.section, kind)) {
            for (const [field, node] of Object.entries(channel.fields)) {
              for (const path of leaves(field, node)) {
                const name = nameOf(kind, path, channel);
                expect(() => unit.get(name), `${def.id} on ${at.map}: ${name}`).not.toThrow();
              }
            }
          }
        }
      }
    },
  );

  test(
    '[38 §3.4] di: `value`, `counter` read; `debounce` read and written, ms ↔ 100 µs',
    { timeout: TIMEOUT },
    async () => {
      await eachWith('unipi.di', async ({ unit, get, set }, channels) => {
        const name = (path: string, channel: Channel) => nameOf('unipi.di', path, channel);
        for (const channel of channels) unit.set(name('debounce', channel), channel.n * 100);
        for (const channel of channels) {
          await get(`${channel.tail}.debounce`, channel.n * 10);
        }
        for (const pattern of PATTERNS) {
          for (const c of channels) unit.set(name('@.value', c), bitOf(c.n, pattern));
          // After the inputs: the simulator counts their rising edges.
          for (const c of channels) unit.set(name('@.counter', c), 0x0001_0000 * c.n + pattern);
          for (const c of channels) {
            await get(c.tail, {
              value: bitOf(c.n, pattern),
              counter: 0x0001_0000 * c.n + pattern,
            });
          }
        }
        for (const channel of channels) {
          await set('SET', `${channel.tail}.debounce`, channel.n + 20);
          expect(unit.get(name('debounce', channel))).toBe((channel.n + 20) * 10);
        }
      });
    },
  );

  test(
    '[38 §3.4] di: `directSwitch` enable, polarity and toggle read and written',
    { timeout: TIMEOUT },
    async () => {
      const keys = ['enable', 'polarity', 'toggle'] as const;
      await eachWith('unipi.di', async ({ unit, written, get, set }, all16) => {
        // DI 15 and 16 of a board code 08 have none.
        const channels = all16.filter(({ fields }) => fields['directSwitch'] !== undefined);
        const name = (key: string, channel: Channel) =>
          nameOf('unipi.di', `directSwitch.${key}`, channel);
        /** The map's coil of the toggle has a name of its own. */
        const coil = (channel: Channel) =>
          of('Enable DirectSwitch Toggle Mode on DI')(channel.s, channel.n);

        for (const key of keys) {
          for (const pattern of PATTERNS) {
            for (const c of channels) {
              for (const other of keys) {
                unit.set(name(other, c), other === key && bitOf(c.n, pattern));
              }
            }
            for (const c of channels) {
              await get(`${c.tail}.directSwitch`, {
                enable: false,
                polarity: false,
                toggle: false,
                [key]: bitOf(c.n, pattern),
              });
            }
          }
        }

        const off = { enable: false, polarity: false, toggle: false };
        const switches = (c: Channel) => [...keys.map((k) => name(k, c)), coil(c)];
        const all = channels.flatMap(switches);
        for (const each of all) unit.set(each, false);
        for (const channel of channels) {
          for (const key of keys) {
            const value = { ...off, [key]: true };
            written.clear();
            await set('SET', `${channel.tail}.directSwitch`, value);

            const now = (k: string) =>
              k === 'toggle'
                ? (written.get(coil(channel)) ?? written.get(name(k, channel)))
                : written.get(name(k, channel));
            expect(Object.fromEntries(keys.map((k) => [k, now(k)]))).toEqual(value);
            // No other channel's switch is on.
            const others = channels.filter((other) => other !== channel).flatMap(switches);
            expect(others.filter((each) => unit.get(each) === true)).toEqual([]);

            await set('SET', `${channel.tail}.directSwitch`, off);
            for (const each of all) unit.set(each, false);
          }
        }
      });
    },
  );

  test('[38 §4] do: bool and pwm read and written, per channel', { timeout: TIMEOUT }, async () => {
    await eachWith('unipi.do', async (world, channels) => {
      const { unit, get, set } = world;
      const coil = (c: Channel) => nameOf('unipi.do', '@.bool.value', c);
      const duty = (c: Channel) => nameOf('unipi.do', '@.pwm.value', c);

      for (const pattern of PATTERNS) {
        for (const c of channels) unit.set(coil(c), bitOf(c.n, pattern));
        for (const c of channels) {
          await get(c.tail, { mode: 'bool', value: bitOf(c.n, pattern) });
        }
      }
      for (const c of channels) unit.set(coil(c), false);
      for (const c of channels) unit.set(duty(c), 1000 + c.n);
      for (const c of channels) await get(c.tail, { mode: 'pwm', value: 1000 + c.n });

      for (const c of channels) {
        await set('SET', c.tail, { mode: 'pwm', value: 2000 + c.n });
        expect(unit.get(duty(c))).toBe(2000 + c.n);
      }
      for (const c of channels) await set('SET', c.tail, { mode: 'pwm', value: 0 });
      await writesBools(world, channels, 'unipi.do', '@.bool.value', (value) => ({
        mode: 'bool',
        value,
      }));
      for (const c of channels) expect(unit.get(duty(c))).toBe(0);
    });
  });

  test('[38 §4] ro and led: read and written', { timeout: TIMEOUT }, async () => {
    for (const kind of ['unipi.ro', 'unipi.led']) {
      await eachWith(kind, async (world, channels) => {
        for (const pattern of PATTERNS) {
          for (const c of channels) world.unit.set(nameOf(kind, '@', c), bitOf(c.n, pattern));
          for (const c of channels) await world.get(c.tail, bitOf(c.n, pattern));
        }
        await writesBools(world, channels, kind, '@', (value) => value);
      });
    }
  });

  test(
    '[12 §11.1] ai: the value in every measuring mode, none when `off`; `inputMode` written',
    { timeout: TIMEOUT },
    async () => {
      /** Register code, variant and a value of it; `off` has no value. */
      const twoModes = [
        [0, 'voltage10', 3.5],
        [1, 'current20', 12.25],
      ] as const;
      const sixModes = [
        [0, 'off', undefined],
        [1, 'voltage10', 3.5],
        [2, 'voltage2_5', 1.25],
        [3, 'current20', 12.25],
        [4, 'resistance3w', 1234.5],
        [5, 'resistance2w', 45000.5],
      ] as const;
      await eachWith('unipi.ai', async ({ unit, where, request, get, set }, channels) => {
        for (const c of channels) {
          const modes = c.s === 1 ? twoModes : sixModes;
          const mode = nameOf('unipi.ai', 'inputMode.mode', c);
          const value = nameOf('unipi.ai', '@.value.voltage10.value', c);
          for (const [code, variant, number] of modes) {
            unit.set(mode, code);
            unit.set(value, number ?? 7.5);
            await get(`${c.tail}.inputMode`, { mode: variant });
            if (number !== undefined) {
              await get(c.tail, { value: { mode: variant, value: number } });
              continue;
            }
            await get(c.tail, { value: { mode: variant } });
            const res = await request('GET', c.tail);
            expect(res.ok ? res.body : res.error, `${where}: GET ${c.tail}`).toHaveProperty(
              'value',
              { mode: variant },
            );
          }
          for (const [code, variant] of modes) {
            await set('SET', `${c.tail}.inputMode`, { mode: variant });
            expect(unit.get(mode)).toBe(code);
          }
        }
      });
    },
  );

  test(
    '[12 §11.1] ao: value and mode written and read, both modes',
    { timeout: TIMEOUT },
    async () => {
      await eachWith('unipi.ao', async ({ unit, get, set }, all) => {
        // A fixed mode has no mode register: the next test.
        const channels = all.filter(({ fields }) => fields['@']?.type === 'union');
        for (const c of channels) {
          const mode = nameOf('unipi.ao', '@.mode', c);
          const value = nameOf('unipi.ao', '@.voltage10.value', c);
          const steps = [
            [0, 'voltage10', 2.5],
            [1, 'current20', 12.25],
          ] as const;
          for (const [code, variant, number] of steps) {
            unit.set(mode, code);
            unit.set(value, number);
            await get(c.tail, { mode: variant, value: number });
          }
          for (const [code, variant, number] of steps) {
            await set('SET', c.tail, { mode: variant, value: number + 1 });
            expect([unit.get(mode), unit.get(value)]).toEqual([code, number + 1]);
            await get(c.tail, { mode: variant, value: number + 1 });
          }
        }
      });
    },
  );

  test(
    '[38 §4] ao, fixed mode: the value read and written, 0..4000 ↔ 0..10 V; no other mode',
    { timeout: TIMEOUT },
    async () => {
      let fixedChannels = 0;
      await eachWith('unipi.ao', async ({ unit, written, where, request, get, set }, all) => {
        const channels = all.filter(({ fields }) => fields['@']?.type === 'fixed');
        fixedChannels += channels.length;
        const steps = [
          [0, 0],
          [1000, 2.5],
          [3000, 7.5],
          [4000, 10],
        ] as const;
        const names = channels.map((c) => nameOf('unipi.ao', '@.value', c));
        for (const [i, c] of channels.entries()) {
          const value = nameOf('unipi.ao', '@.value', c);
          for (const [raw, volts] of steps) {
            unit.set(value, raw);
            await get(c.tail, { mode: 'voltage10', value: volts });
          }
          for (const each of names) unit.set(each, 0);
          for (const [raw, volts] of [...steps].reverse()) {
            await set('SET', c.tail, { mode: 'voltage10', value: volts });
            expect(names.map((each) => unit.get(each))).toEqual(
              names.map((_, j) => (i === j ? raw : 0)),
            );
          }
          written.clear();
          const res = await request('SET', c.tail, { mode: 'current20', value: 8 });
          expect(res.ok ? 'ok' : res.error.kind, `${where}: SET ${c.tail}`).toBe('bad-payload');
          expect([...written]).toEqual([]);
        }
      });
      expect(fixedChannels, 'no AO with a fixed mode').toBeGreaterThan(0);
    },
  );

  test(
    '[12 §11.2] sectionWatchdog: its fields read and written; `saveConfig`, `reset` write their coils',
    { timeout: TIMEOUT },
    async () => {
      await eachWith('unipi.sectionWatchdog', async ({ unit, written, get, set }, channels) => {
        for (const c of channels) {
          unit.set(MWD_STATUS, 0b01);
          unit.set(MWD_TIMEOUT, 5000);
          await get(`${c.tail}.enabled`, true);
          await get(`${c.tail}.rebootDetected`, { value: false });
          await get(`${c.tail}.timeoutMs`, 5000);
          unit.set(MWD_STATUS, 0b10);
          await get(`${c.tail}.enabled`, false);
          await get(`${c.tail}.rebootDetected`, { value: true });

          await set('SET', `${c.tail}.enabled`, true);
          expect(unit.get(MWD_STATUS)).toBe(0b11);
          await set('SET', `${c.tail}.timeoutMs`, 2500);
          expect(unit.get(MWD_TIMEOUT)).toBe(2500);

          for (const [method, coil] of [
            ['saveConfig', MWD_SAVE],
            ['reset', MWD_RESET],
          ] as const) {
            written.clear();
            await set('CALL', `${c.tail}.${method}`);
            expect([...written]).toEqual([[coil, true]]);
          }
        }
      });
    },
  );

  test(
    '[12 §11.2] pwmOpt: `prescaler`, `cycle` read and written',
    { timeout: TIMEOUT },
    async () => {
      await eachWith('unipi.pwmOpt', async ({ unit, get, set }, channels) => {
        for (const c of channels) {
          for (const [field, number] of [
            ['prescaler', 47],
            ['cycle', 999],
          ] as const) {
            const name = nameOf('unipi.pwmOpt', field, c);
            unit.set(name, number);
            await get(`${c.tail}.${field}`, number);
            await set('SET', `${c.tail}.${field}`, number + 1);
            expect(unit.get(name)).toBe(number + 1);
          }
        }
      });
    },
  );

  test('[12 §11.2] the fields of info and storage are read', { timeout: TIMEOUT }, async () => {
    const values = {
      'unipi.info': {
        firmwareVersion: 0x0601,
        firmwareId: 12,
        hardwareId: 34,
        serial: 0x1234_5678,
        vref: 3300,
      },
      'unipi.storage': { eraseCyclesPct: 3, goodBlocksPct: 98 },
    };
    for (const [kind, fields] of Object.entries(values)) {
      await eachWith(kind, async ({ unit, get }, channels) => {
        for (const c of channels) {
          for (const [field, number] of Object.entries(fields)) {
            unit.set(nameOf(kind, `${field}.value`, c), number);
            await get(`${c.tail}.${field}`, { value: number });
          }
        }
      });
    }
  });
});
