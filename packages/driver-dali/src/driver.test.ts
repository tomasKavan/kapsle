import { describe, expect, it } from 'vitest';

import {
  daliRig,
  LINE,
  MODBUS,
  RigFactory,
  SERIAL,
  startedRig,
  type Rig,
} from './testing/dali-driver-fixtures.js';
import { FakeDaliController } from './testing/fake-dali-controller.js';
import { introspect as introspected } from './testing/gear-fixtures.js';

const oneBus = () => new RigFactory({ 0: new FakeDaliController() });
const twoBuses = () => new RigFactory({ 0: new FakeDaliController(), 1: new FakeDaliController() });

/** The answer of `$introspect`. */
async function introspect(rig: Rig) {
  const response = await rig.get('$introspect');
  if (!response.ok) throw new Error(response.error.detail);
  return response.body;
}

/** The `dali.raw` devices of `$introspect`, without those of the other sections. */
async function rawDevices(rig: Rig) {
  const { devices } = await introspected(rig);
  return devices.filter((device) => device.kind === 'dali.raw');
}

describe('configure() of the `dali` driver', () => {
  it('[18 §2] resolves `ctrl.use` and gives `create` the decoded `ctrl.config`', async () => {
    const factory = oneBus();
    const rig = await daliRig({
      factory,
      // A `timestamp` is epoch seconds on the wire (06 §2): 2026-01-02T03:04:05Z.
      ctrl: { use: 'dali-fake', config: { since: 1_767_323_045 } },
    });

    await rig.configure();

    expect(rig.ctx.plugins.loads).toContainEqual(['dali-controller', 'dali-fake']);
    expect(factory.created.map((created) => created.config)).toEqual([
      { since: new Date('2026-01-02T03:04:05.000Z') },
    ]);
  });

  it('[18 §2] rejects an unknown `ctrl.use`', async () => {
    const factory = oneBus();
    const rig = await daliRig({ factory, ctrl: { use: 'no-such-controller' } });

    await expect(rig.configure()).rejects.toThrow();
    expect(factory.created).toEqual([]);
  });

  it('[18 §2] rejects a `ctrl.config` the factory refuses', async () => {
    const factory = oneBus();
    // A date string is not the wire form of a `timestamp` (06 §2).
    const rig = await daliRig({
      factory,
      ctrl: { use: 'dali-fake', config: { since: '2026-01-02T03:04:05.000Z' } },
    });

    await expect(rig.configure()).rejects.toThrow();
    expect(factory.created).toEqual([]);
  });

  it.each([
    { accepts: ['modbus'] as const, transport: LINE },
    { accepts: ['line'] as const, transport: MODBUS },
  ])(
    '[18 §2] rejects a transport the factory does not accept, `create` not run: only $accepts',
    async ({ accepts, transport }) => {
      const factory = new RigFactory({ 0: new FakeDaliController() }, accepts);
      const rig = await daliRig({ factory, transport });

      await expect(rig.configure()).rejects.toThrow();
      expect(factory.created).toEqual([]);
    },
  );

  it('[18 §3] rejects an empty bus map', async () => {
    const rig = await daliRig({ factory: new RigFactory({}) });

    await expect(rig.configure()).rejects.toThrow();
  });

  it('[18 §4.1] passes `transport.line` unchanged and gives `create` that transport', async () => {
    const factory = oneBus();
    const line = { ...SERIAL, dataBits: 8, stopBits: 1, parity: 'even' } as const;
    const rig = await daliRig({ factory, transport: { kind: 'line', line } });

    await rig.configure();

    expect(rig.lines.map((made) => made.config)).toEqual([line]);
    expect(rig.lines[0]?.deps).toMatchObject({ clock: rig.ctx.clock, log: rig.ctx.log });
    expect(factory.created).toHaveLength(1);
    expect(factory.created[0]?.transport).toBe(rig.lines[0]?.transport);
    expect(factory.deps).toEqual([expect.objectContaining({ clock: rig.ctx.clock })]);
    expect(factory.deps).toEqual([expect.objectContaining({ log: rig.ctx.log })]);
    expect(rig.modbus).toEqual([]);
  });

  it('[18 §4.2] makes a modbus transport of `transport.modbus` for `create`', async () => {
    const factory = oneBus();
    const rig = await daliRig({ factory, transport: MODBUS });

    await rig.configure();

    expect(rig.modbus.map((made) => made.config)).toEqual([MODBUS.modbus]);
    expect(rig.modbus[0]?.ctx).toBe(rig.ctx);
    expect(factory.created[0]?.transport).toBe(rig.modbus[0]?.transport);
    expect(rig.lines).toEqual([]);
  });
});

describe('the running `dali` driver', () => {
  it('[18 §2] is created, configures and starts on a frozen context', async () => {
    const bus = new FakeDaliController();
    const rig = await daliRig({ factory: new RigFactory({ 0: bus }) });
    expect(Object.isFrozen(rig.ctx)).toBe(true);

    await rig.configure();
    await rig.driver.start();

    expect(bus.state).toBe('open');
    expect(await introspect(rig)).toMatchObject({ devices: [{ tail: 'bus.0.raw' }] });
  });

  it('[18 §3] opens every controller at start and closes it at stop', async () => {
    const buses = [new FakeDaliController(), new FakeDaliController()] as const;
    const rig = await startedRig({ factory: new RigFactory({ 0: buses[0], 1: buses[1] }) });

    expect(buses.map((bus) => bus.state)).toEqual(['open', 'open']);

    await rig.driver.drain();
    await rig.driver.stop();

    expect(buses.map((bus) => bus.state)).toEqual(['closed', 'closed']);
  });

  it.each([
    { name: 'one bus binds `bus.0.raw`', factory: oneBus, tails: ['bus.0.raw'] },
    { name: 'two buses bind two', factory: twoBuses, tails: ['bus.0.raw', 'bus.1.raw'] },
  ])('[18 §7] $name', async ({ factory, tails }) => {
    const rig = await startedRig({ factory: factory() });

    expect(await rawDevices(rig)).toMatchObject(tails.map((tail) => ({ tail })));
  });

  it("[18 §3] takes a bus index from the controller's own map", async () => {
    const factory = new RigFactory({ 2: new FakeDaliController(), 7: new FakeDaliController() });
    const rig = await startedRig({ factory });

    expect(await rawDevices(rig)).toMatchObject([{ tail: 'bus.2.raw' }, { tail: 'bus.7.raw' }]);
  });

  it('[18 §7] defines the groups of each bus and puts raw into `bus.<i>`', async () => {
    const rig = await startedRig({ factory: twoBuses() });

    const body = await introspect(rig);

    for (const i of ['0', '1']) {
      expect(body).toHaveProperty(['groups', `bus.${i}`], { label: { en: `Bus ${i}` } });
      expect(body).toHaveProperty(['groups', `bus.${i}/gear`], {
        label: { en: 'Gear' },
        parent: `bus.${i}`,
      });
      expect(body).toHaveProperty(['groups', `bus.${i}/group`], {
        label: { en: 'Groups' },
        parent: `bus.${i}`,
      });
    }
    expect(await rawDevices(rig)).toMatchObject([
      { tail: 'bus.0.raw', group: 'bus.0' },
      { tail: 'bus.1.raw', group: 'bus.1' },
    ]);
  });
});
