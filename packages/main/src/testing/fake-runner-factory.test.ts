import { driverId, type ModuleDescriptor } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { FakeRunnerFactory } from './fake-runner-factory.js';
import { moduleRegistry } from './module-fixtures.js';

const registry = await moduleRegistry();
const descriptor = await registry.resolve<ModuleDescriptor<unknown>>('driver', 'module-ok');

const spawn = (factory: FakeRunnerFactory, kind: 'driver' | 'api', id: string) =>
  factory.spawn(descriptor, kind, id, 'module-ok', 'worker_thread', []);

describe('FakeRunnerFactory', () => {
  it("[02 §10.9] records every spawn, and all runners' calls in one order", async () => {
    const factory = new FakeRunnerFactory();
    const a = spawn(factory, 'driver', 'a');
    const b = spawn(factory, 'api', 'b');

    await a.configure({ name: 'a' });
    await b.configure({ name: 'b' });
    await a.start();
    await b.stop();

    expect(factory.spawned).toEqual([
      { kind: 'driver', id: 'a', type: 'module-ok', placement: 'worker_thread', links: [] },
      { kind: 'api', id: 'b', type: 'module-ok', placement: 'worker_thread', links: [] },
    ]);
    expect(factory.calls).toEqual([
      { kind: 'driver', id: 'a', method: 'configure', args: [{ name: 'a' }] },
      { kind: 'api', id: 'b', method: 'configure', args: [{ name: 'b' }] },
      { kind: 'driver', id: 'a', method: 'start', args: [] },
      { kind: 'api', id: 'b', method: 'stop', args: [] },
    ]);
  });

  it('[02 §10.9] a driver and an api with one id are two runners', async () => {
    const factory = new FakeRunnerFactory();
    spawn(factory, 'driver', 'x');
    spawn(factory, 'api', 'x');

    await factory.runner('api', 'x').start();

    expect(factory.runner('driver', 'x').calls).toEqual([]);
    expect(factory.runner('api', 'x').calls).toEqual([{ method: 'start', args: [] }]);
  });

  it('[02 §10.9] records setDaemonLogFile in its calls alone; no args for undefined', () => {
    const factory = new FakeRunnerFactory();
    const a = spawn(factory, 'driver', 'a');

    a.setDaemonLogFile('/var/log/kapsle.log');
    a.setDaemonLogFile(undefined);

    expect(factory.calls).toEqual([
      { kind: 'driver', id: 'a', method: 'setDaemonLogFile', args: ['/var/log/kapsle.log'] },
      { kind: 'driver', id: 'a', method: 'setDaemonLogFile', args: [] },
    ]);
    expect(factory.runner('driver', 'a').calls).toEqual([]);
  });

  it('[02 §10.9] records setPrivateLinks in its calls alone', () => {
    const factory = new FakeRunnerFactory();
    const b = spawn(factory, 'api', 'b');

    b.setPrivateLinks([driverId('EXT')]);
    b.setPrivateLinks([]);

    expect(factory.calls).toEqual([
      { kind: 'api', id: 'b', method: 'setPrivateLinks', args: [['EXT']] },
      { kind: 'api', id: 'b', method: 'setPrivateLinks', args: [[]] },
    ]);
    expect(factory.runner('api', 'b').calls).toEqual([]);
  });

  it('[02 §10.9] hold() keeps the call pending until released', async () => {
    const factory = new FakeRunnerFactory();
    spawn(factory, 'driver', 'a');
    const runner = factory.runner('driver', 'a');
    const release = runner.hold('start');
    let done = false;

    const starting = runner.start().then(() => {
      done = true;
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(done).toBe(false);
    release();
    await starting;
    expect(runner.state).toBe('running');
  });

  it('[02 §10.9] failAt() rejects with the given error', async () => {
    const factory = new FakeRunnerFactory();
    spawn(factory, 'driver', 'a');
    const runner = factory.runner('driver', 'a');
    const error = new Error('no');
    runner.failAt('configure', error);

    await expect(runner.configure({})).rejects.toBe(error);
    expect(runner.state).toBe('failed');
  });
});
