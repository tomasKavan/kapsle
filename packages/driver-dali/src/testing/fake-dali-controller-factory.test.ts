import { FakeLineTransport } from '@kapsle/line-kit/testing';
import { FakeClock, FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  isDaliControllerFactory,
  type DaliController,
  type DaliControllerFactory,
} from '../index.js';
import { FakeDaliController, FakeDaliControllerFactory } from './index.js';

const transport = (): FakeLineTransport => new FakeLineTransport({ clock: new FakeClock() });

describe('FakeDaliControllerFactory', () => {
  it('[18 §12.1] create returns the given busIndex → controller map', () => {
    const zero = new FakeDaliController();
    const two = new FakeDaliController();
    const factory: DaliControllerFactory<unknown> = new FakeDaliControllerFactory({
      0: zero,
      2: two,
    });

    const buses = factory.create(
      transport(),
      {},
      { clock: new FakeClock(), log: new FakeLogger() },
    );

    expect([...buses.keys()]).toEqual([0, 2]);
    expect(buses.get(0)).toBe(zero);
    expect(buses.get(2)).toBe(two);
  });

  it('[18 §12.1] created records the transport and config of each create', () => {
    const factory = new FakeDaliControllerFactory({ 0: new FakeDaliController() });
    const line = transport();
    const config = { unit: 1 };
    expect(factory.created).toEqual([]);

    factory.create(line, config);

    expect(factory.created).toHaveLength(1);
    expect(factory.created[0]?.transport).toBe(line);
    expect(factory.created[0]?.config).toBe(config);
  });

  it('[18 §12.1] the fakes implement DaliController and DaliControllerFactory', () => {
    expectTypeOf<FakeDaliController>().toExtend<DaliController>();
    expectTypeOf<FakeDaliControllerFactory>().toExtend<DaliControllerFactory<unknown>>();
  });

  it('[18 §12.1] the factory passes isDaliControllerFactory', () => {
    const factory = new FakeDaliControllerFactory({ 0: new FakeDaliController() });

    expect(isDaliControllerFactory(factory, factory.ctrlKind)).toBe(true);
  });
});
