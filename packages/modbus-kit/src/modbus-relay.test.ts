import { createDriverKit, RejectedPayload } from '@kapsle/driver-kit';
import {
  address,
  createKit,
  deadlineFrom,
  driverId,
  messageId,
  millis,
  tail,
  type CallOutcome,
  type ResponseError,
  type Value,
} from '@kapsle/module-sdk';
import { fakeContext, type FakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { createModbusTransport } from './create-modbus-transport.js';
import type { ModbusExceptionKind } from './modbus-exception-kind.js';
import type { ModbusHealth } from './modbus-health.js';
import { MODBUS_RAW, type ModbusHealthArgs, type ModbusRawHealth } from './modbus-raw.js';
import type { ModbusTransport } from './modbus-transport.js';

const RS = driverId('rs485-1');

type Method = Exclude<keyof typeof MODBUS_RAW.fields, 'health'>;
type Failure = Extract<CallOutcome<never, ModbusExceptionKind>, { ok: false }>;

const RESULTS = {
  readCoils: [true, false],
  readDiscreteInputs: [false, true],
  readHoldingRegisters: [11, 22],
  readInputRegisters: [33, 44],
  writeSingleCoil: true,
  writeSingleRegister: 7,
  writeMultipleCoils: undefined,
  writeMultipleRegisters: undefined,
  updateRegister: 5,
};

const AT = { unitId: 3, address: 16 };

/** Each method: how a facade is asked, and the args that must arrive at the owner. */
const REQUESTS: readonly {
  readonly method: Method;
  readonly args: Value;
  readonly ask: (t: ModbusTransport) => Promise<unknown>;
}[] = [
  {
    method: 'readCoils',
    args: { ...AT, count: 2 },
    ask: (t) => t.readCoils({ ...AT, count: 2 }),
  },
  {
    method: 'readDiscreteInputs',
    args: { ...AT, count: 2 },
    ask: (t) => t.readDiscreteInputs({ ...AT, count: 2 }),
  },
  {
    method: 'readHoldingRegisters',
    args: { ...AT, count: 2 },
    ask: (t) => t.readHoldingRegisters({ ...AT, count: 2 }),
  },
  {
    method: 'readInputRegisters',
    args: { ...AT, count: 2 },
    ask: (t) => t.readInputRegisters({ ...AT, count: 2 }),
  },
  {
    method: 'writeSingleCoil',
    args: { ...AT, value: true },
    ask: (t) => t.writeSingleCoil({ ...AT, value: true }),
  },
  {
    method: 'writeSingleRegister',
    args: { ...AT, value: 7 },
    ask: (t) => t.writeSingleRegister({ ...AT, value: 7 }),
  },
  {
    method: 'writeMultipleCoils',
    args: { ...AT, values: [true, false] },
    ask: (t) => t.writeMultipleCoils({ ...AT, values: [true, false] }),
  },
  {
    method: 'writeMultipleRegisters',
    args: { ...AT, values: [1, 2] },
    ask: (t) => t.writeMultipleRegisters({ ...AT, values: [1, 2] }),
  },
  {
    method: 'updateRegister',
    args: { ...AT, mask: 1, value: 5 },
    ask: (t) => t.updateRegister({ ...AT, mask: 1, value: 5 }),
  },
];

const TIMEOUT: Failure = { ok: false, kind: 'timeout', detail: 'no reply' };
const REFUSED: Failure = {
  ok: false,
  kind: 'domain-error',
  domainErrorKind: 'illegal-data-address',
  detail: 'refused',
  info: { code: 2 },
};
const GATEWAY: Failure = {
  ok: false,
  kind: 'domain-error',
  domainErrorKind: 'gateway-target-device-failed-to-respond',
  detail: 'the gateway got no answer',
  info: { code: 11 },
};

function healthOf(state: ModbusHealth['state']): ModbusRawHealth {
  return { state, consecutiveFailures: 0, lastSuccessAt: undefined };
}

/** What the owner answers; a test changes it. */
interface Script {
  /** `undefined`: the method succeeds. */
  answer: (unitId: number) => Failure | undefined;
  health: (unitId: number | undefined) => Promise<CallOutcome<ModbusRawHealth>>;
  /** What the messaging layer answers to a method instead of the owner (05 §8). */
  refusal?: Exclude<ResponseError['kind'], 'domain-error'>;
  /** A method `CALL` gets no answer at all. */
  silent?: boolean;
}

function healthy(state: ModbusHealth['state']): Promise<CallOutcome<ModbusRawHealth>> {
  return Promise.resolve({ ok: true, result: healthOf(state) });
}

const other = createKit('device').device('acme.other', {
  '@': createKit('device').channel(createKit('device').Values.bool()),
});

/**
 * A driver `rs485-1` of real `driver-kit`, linked to `consumer`. It is attached with an empty
 * table; `bind()` puts `MODBUS_RAW` at `raw`, scripted.
 */
function makeOwner(consumer: FakeContext) {
  const ctx = fakeContext({ id: RS });
  ctx.plugins.add('device', MODBUS_RAW.kind, MODBUS_RAW);
  ctx.plugins.add('device', other.kind, other);
  const kit = createDriverKit(ctx);
  const script: Script = { answer: () => undefined, health: () => healthy('degraded') };

  const handler = <R>(result: R) => ({
    onCall: (args: { readonly unitId: number }): Promise<CallOutcome<R, ModbusExceptionKind>> =>
      Promise.resolve(script.answer(args.unitId) ?? { ok: true, result }),
  });
  const bind = (): void => {
    kit.bindDevice(tail('raw'), MODBUS_RAW, {
      readCoils: handler(RESULTS.readCoils),
      readDiscreteInputs: handler(RESULTS.readDiscreteInputs),
      readHoldingRegisters: handler(RESULTS.readHoldingRegisters),
      readInputRegisters: handler(RESULTS.readInputRegisters),
      writeSingleCoil: handler(RESULTS.writeSingleCoil),
      writeSingleRegister: handler(RESULTS.writeSingleRegister),
      writeMultipleCoils: handler(RESULTS.writeMultipleCoils),
      writeMultipleRegisters: handler(RESULTS.writeMultipleRegisters),
      updateRegister: handler(RESULTS.updateRegister),
      health: { onCall: (args: ModbusHealthArgs) => script.health(args.unitId) },
    });
  };

  consumer.messaging.peer(RS, {
    onRequest: (req) => {
      const method = req.method === 'CALL' && req.address !== address(RS, tail('raw.health'));
      if (method && script.silent === true) return new Promise(() => undefined);
      if (method && script.refusal !== undefined) {
        const error = { kind: script.refusal, detail: 'refused by the messaging layer' };
        const id = messageId('refusal');
        return Promise.resolve({ v: 1, id, re: id, ok: false, error });
      }
      return ctx.messaging.request(req);
    },
    onEmit: ctx.messaging.onEmit,
    expand: ctx.messaging.expand,
  });
  return { ctx, kit, script, bind };
}

async function settle(...contexts: readonly FakeContext[]): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    for (const ctx of contexts) await ctx.clock.advance(millis(0));
  }
}

function relay(ctx: FakeContext): ModbusTransport {
  return createModbusTransport({ kind: 'modbus-relay', driverId: RS }, ctx);
}

/** The `CALL`s the facade sent, without the health reads unless asked for. */
function calls(ctx: FakeContext, opts: { readonly health?: boolean } = {}) {
  return ctx.messaging.calls.filter(
    (req) =>
      req.method === 'CALL' &&
      (opts.health === true || req.address !== address(RS, tail('raw.health'))),
  );
}

/** An open facade on a bound owner, the check done. */
async function matched() {
  const ctx = fakeContext();
  const owner = makeOwner(ctx);
  owner.bind();
  owner.kit.attach();
  const t = relay(ctx);
  await t.open();
  await settle(owner.ctx, ctx);
  return { ctx, owner, t };
}

function read(t: ModbusTransport, unitId = 3) {
  return t.readHoldingRegisters({ unitId, address: 16, count: 2 });
}

const OK = { ok: true, result: [11, 22] };

describe('the target check of a modbus-relay facade', () => {
  it('[11 §9] `open()` resolves with the owner not started', async () => {
    const ctx = fakeContext();
    makeOwner(ctx);
    ctx.messaging.linkDown(RS);

    await expect(relay(ctx).open()).resolves.toBeUndefined();
  });

  it('[11 §9] until `raw` matches, a request is `unreachable` and no `CALL` is sent', async () => {
    const ctx = fakeContext();
    const owner = makeOwner(ctx);
    ctx.messaging.linkDown(RS);
    const t = relay(ctx);
    await t.open();
    await settle(ctx);

    for (const { method, ask } of REQUESTS) {
      expect(await ask(t), method).toMatchObject({ ok: false, kind: 'unreachable' });
    }
    expect(calls(ctx, { health: true })).toEqual([]);

    owner.bind();
    owner.kit.attach();
    ctx.messaging.linkUp(RS);
    await settle(owner.ctx, ctx);

    expect(await read(t)).toEqual(OK);
  });

  it.each([
    { name: 'no device at `raw`', prepare: () => undefined },
    {
      name: 'another type at `raw`',
      prepare: (owner: ReturnType<typeof makeOwner>) => {
        owner.kit.bindDevice(tail('raw'), other, { '@': { onGet: () => true } });
      },
    },
  ])(
    '[11 §9] no match ($name): `unreachable`, `offline` for units and line, one logged error',
    async ({ prepare }) => {
      const ctx = fakeContext();
      const owner = makeOwner(ctx);
      prepare(owner);
      owner.kit.attach();
      const t = relay(ctx);
      await t.open();
      await settle(owner.ctx, ctx);

      expect(await read(t)).toMatchObject({ ok: false, kind: 'unreachable' });
      expect(await read(t, 4)).toMatchObject({ ok: false, kind: 'unreachable' });

      expect(calls(ctx, { health: true })).toEqual([]);
      expect(t.health(3).state).toBe('offline');
      expect(t.health(200).state).toBe('offline');
      expect(t.health().state).toBe('offline');
      expect(ctx.log.entries.filter(({ level }) => level === 'error')).toHaveLength(1);
    },
  );

  it('[11 §9] a matching table later lets requests through, a non-matching one holds them', async () => {
    const ctx = fakeContext();
    const owner = makeOwner(ctx);
    owner.kit.attach();
    const t = relay(ctx);
    await t.open();
    await settle(owner.ctx, ctx);
    expect(await read(t)).toMatchObject({ kind: 'unreachable' });

    owner.bind();
    await settle(owner.ctx, ctx);
    expect(await read(t)).toEqual(OK);

    owner.kit.unbindDevice(tail('raw'));
    await settle(owner.ctx, ctx);
    expect(await read(t)).toMatchObject({ kind: 'unreachable' });
    expect(calls(ctx)).toHaveLength(1);

    owner.bind();
    await settle(owner.ctx, ctx);
    expect(await read(t)).toEqual(OK);
  });

  it('[11 §4] `close()` ends the watch; requests then answer `unreachable`, no `CALL`', async () => {
    const { ctx, owner, t } = await matched();

    await t.close();
    await settle(owner.ctx, ctx);

    expect(ctx.messaging.listSubscriptions()).toEqual([]);
    for (const { method, ask } of REQUESTS) {
      expect(await ask(t), method).toMatchObject({ ok: false, kind: 'unreachable' });
    }
    expect(calls(ctx, { health: true })).toEqual([]);
  });
});

describe('the requests of a modbus-relay facade', () => {
  it.each(REQUESTS)(
    '[11 §4] `$method` is one `CALL` on `rs485-1:raw.$method`',
    async ({ method, args, ask }) => {
      const { ctx, t } = await matched();

      const outcome = await ask(t);

      expect(outcome).toEqual({ ok: true, result: RESULTS[method] });
      expect(calls(ctx, { health: true })).toHaveLength(1);
      expect(calls(ctx)[0]?.address).toBe(address(RS, tail(`raw.${method}`)));
      expect(calls(ctx)[0]?.payload).toEqual(args);
    },
  );

  it.each<Failure>([
    TIMEOUT,
    { ok: false, kind: 'unreachable', detail: 'the unit is offline' },
    REFUSED,
  ])('[11 §5] the owner’s `$kind` comes back unchanged', async (failure) => {
    const { owner, t } = await matched();
    owner.script.answer = () => failure;

    for (const { method, ask } of REQUESTS) expect(await ask(t), method).toEqual(failure);
  });

  it('[11 §4] the caller’s `deadline` goes with the `CALL`', async () => {
    const { ctx, t } = await matched();
    const deadline = deadlineFrom(ctx.clock, millis(321));

    await t.readHoldingRegisters({ unitId: 3, address: 16, count: 2, deadline });

    expect(calls(ctx)[0]?.deadline).toEqual(deadline);
  });

  it.each([
    { refusal: 'not-ready', kind: 'unreachable' },
    { refusal: 'unknown-address', kind: 'unreachable' },
    { refusal: 'deadline-exceeded', kind: 'timeout' },
    { refusal: 'link-down', kind: 'timeout' },
  ] as const)(
    '[05 §8] a write the messaging layer answers `$refusal` is `$kind`',
    async ({ refusal, kind }) => {
      const { owner, t } = await matched();
      owner.script.refusal = refusal;

      expect(await t.writeSingleRegister({ ...AT, value: 7 })).toMatchObject({ ok: false, kind });
    },
  );

  it('[05 §8] a link that drops under a write in flight is `timeout`', async () => {
    const { ctx, owner, t } = await matched();
    owner.script.silent = true;
    const write = t.writeSingleRegister({ ...AT, value: 7 });
    await settle(owner.ctx, ctx);

    ctx.messaging.linkDown(RS);

    expect(await write).toMatchObject({ ok: false, kind: 'timeout' });
  });

  it('[05 §8] with the link down after the check matched: `unreachable`, no `CALL`', async () => {
    const { ctx, owner, t } = await matched();
    ctx.messaging.linkDown(RS);
    await settle(owner.ctx, ctx);

    expect(await t.writeSingleRegister({ ...AT, value: 7 })).toMatchObject({
      ok: false,
      kind: 'unreachable',
    });

    expect(calls(ctx, { health: true })).toEqual([]);
    expect(t.health(3).state).toBe('offline');
  });

  it('[09 §6] `raw` in `$unreachable` is no match; requests pass once it is out', async () => {
    const { ctx, owner, t } = await matched();

    owner.kit.setReachable([tail('raw')], false);
    await settle(owner.ctx, ctx);

    expect(await read(t)).toMatchObject({ ok: false, kind: 'unreachable' });
    expect(t.health().state).toBe('offline');
    expect(calls(ctx, { health: true })).toEqual([]);

    owner.kit.setReachable([tail('raw')], true);
    await settle(owner.ctx, ctx);
    expect(await read(t)).toEqual(OK);
  });

  it('[11 §9] one step outside the limits rejects with `RejectedPayload`, no `CALL`', async () => {
    const { ctx, t } = await matched();
    const at = { unitId: 1, address: 0 };
    const outside: Readonly<Record<string, () => Promise<unknown>>> = {
      'unit 256': () => t.readCoils({ unitId: 256, address: 0, count: 1 }),
      'unit -1': () => t.readCoils({ unitId: -1, address: 0, count: 1 }),
      'address 65536': () => t.readCoils({ unitId: 1, address: 65536, count: 1 }),
      'a fraction': () => t.readCoils({ unitId: 1, address: 0.5, count: 1 }),
      'count 0': () => t.readHoldingRegisters({ ...at, count: 0 }),
      '126 registers': () => t.readHoldingRegisters({ ...at, count: 126 }),
      '126 input registers': () => t.readInputRegisters({ ...at, count: 126 }),
      '2001 coils': () => t.readCoils({ ...at, count: 2001 }),
      '2001 inputs': () => t.readDiscreteInputs({ ...at, count: 2001 }),
      'past 65536': () => t.readCoils({ unitId: 1, address: 65535, count: 2 }),
      'no values': () => t.writeMultipleRegisters({ ...at, values: [] }),
      '124 values': () =>
        t.writeMultipleRegisters({ ...at, values: new Array<number>(124).fill(0) }),
      '1969 coils': () =>
        t.writeMultipleCoils({ ...at, values: new Array<boolean>(1969).fill(false) }),
      'a value 65536': () => t.writeSingleRegister({ ...at, value: 65536 }),
      'one of the values': () => t.writeMultipleRegisters({ ...at, values: [0, -1] }),
      'a mask 65536': () => t.updateRegister({ ...at, mask: 65536, value: 0 }),
    };

    for (const [name, request] of Object.entries(outside)) {
      await expect(request(), name).rejects.toBeInstanceOf(RejectedPayload);
    }
    expect(calls(ctx, { health: true })).toEqual([]);
  });
});

describe('the health of a modbus-relay facade', () => {
  it('[11 §9] is `unknown` before the first request', async () => {
    const { t } = await matched();

    expect(t.health(3).state).toBe('unknown');
    expect(t.health().state).toBe('unknown');
  });

  it.each([
    { name: 'a reply', failure: undefined },
    { name: 'a Modbus exception', failure: REFUSED },
  ])('[11 §9] $name sets `online`', async ({ failure }) => {
    const { owner, t } = await matched();
    owner.script.answer = () => failure;

    await read(t);

    expect(t.health(3).state).toBe('online');
  });

  it('[11 §9] a failed request: `offline` of the owner is there when it resolves', async () => {
    const { ctx, owner, t } = await matched();
    owner.script.answer = () => TIMEOUT;
    owner.script.health = () => healthy('offline');

    await read(t);

    expect(t.health(3).state).toBe('offline');
    const sent = calls(ctx, { health: true });
    expect(sent[1]?.address).toBe(address(RS, tail('raw.health')));
    expect(sent[1]?.payload).toEqual({ unitId: 3 });
  });

  it('[11 §4] a `gateway-…` exception reads the owner’s health and reaches the caller', async () => {
    const { ctx, owner, t } = await matched();
    owner.script.answer = () => GATEWAY;
    owner.script.health = () => healthy('offline');

    expect(await read(t)).toEqual(GATEWAY);

    expect(t.health(3).state).toBe('offline');
    expect(calls(ctx, { health: true })).toHaveLength(2);
  });

  it('[11 §9] a failed health read gives `offline`', async () => {
    const { owner, t } = await matched();
    owner.script.answer = () => TIMEOUT;
    owner.script.health = () => Promise.resolve({ ok: false, kind: 'unreachable', detail: 'gone' });

    expect(await read(t)).toEqual(TIMEOUT);

    expect(t.health(3).state).toBe('offline');
  });

  /** A failed request with a deadline of 200 ms whose health read is not answered yet. */
  async function hangingHealthRead() {
    const rig = await matched();
    let answer: (health: CallOutcome<ModbusRawHealth>) => void = () => undefined;
    const held = new Promise<CallOutcome<ModbusRawHealth>>((resolve) => {
      answer = resolve;
    });
    rig.owner.script.answer = () => TIMEOUT;
    rig.owner.script.health = () => held;
    const settled: unknown[] = [];
    const deadline = deadlineFrom(rig.ctx.clock, millis(200));
    void rig.t
      .readHoldingRegisters({ unitId: 3, address: 16, count: 2, deadline })
      .then((outcome) => settled.push(outcome));
    await settle(rig.owner.ctx, rig.ctx);
    return { ...rig, settled, answer };
  }

  it('[11 §9] a health read that does not answer holds the request to its deadline only', async () => {
    const { ctx, settled } = await hangingHealthRead();

    await ctx.clock.advance(millis(199));
    expect(settled).toEqual([]);

    await ctx.clock.advance(millis(1));
    await settle(ctx);
    expect(settled).toEqual([TIMEOUT]);
  });

  it('[11 §4] a later answer of that health read still updates the copy', async () => {
    const { ctx, owner, t, answer } = await hangingHealthRead();
    await ctx.clock.advance(millis(200));

    answer(await healthy('degraded'));
    await settle(owner.ctx, ctx);

    expect(t.health(3).state).toBe('degraded');
  });

  it('[11 §4] a request whose deadline has passed does not wait for the health read', async () => {
    const { ctx, owner, t } = await matched();
    owner.script.silent = true;
    owner.script.health = () => new Promise(() => undefined);
    const settled: unknown[] = [];
    const deadline = deadlineFrom(ctx.clock, millis(200));
    void t
      .readHoldingRegisters({ unitId: 3, address: 16, count: 2, deadline })
      .then((outcome) => settled.push(outcome));

    await ctx.clock.advance(millis(200));
    await settle(owner.ctx, ctx);

    expect(settled).toMatchObject([{ ok: false, kind: 'timeout' }]);
  });

  it('[11 §4] a late health read does not undo a later answered request', async () => {
    const { ctx, owner, t, answer } = await hangingHealthRead();
    await ctx.clock.advance(millis(200));
    owner.script.answer = () => undefined;
    expect(await read(t)).toEqual(OK);

    answer(await healthy('offline'));
    await settle(owner.ctx, ctx);

    expect(t.health(3).state).toBe('online');
  });

  it('[11 §4] a request held back by the check sets the unit `offline`', async () => {
    const ctx = fakeContext();
    makeOwner(ctx);
    ctx.messaging.linkDown(RS);
    const t = relay(ctx);
    await t.open();
    await settle(ctx);
    expect(t.health(3).state).toBe('unknown');

    await read(t);

    expect(t.health(3).state).toBe('offline');
    expect(t.health(4).state).toBe('unknown');
  });

  it.each<{ units: ModbusHealth['state'][]; line: ModbusHealth['state'] }>([
    { units: ['online', 'online'], line: 'online' },
    { units: ['online', 'offline'], line: 'degraded' },
    { units: ['online', 'degraded'], line: 'degraded' },
    { units: ['offline', 'offline'], line: 'offline' },
    { units: ['offline', 'probing'], line: 'offline' },
  ])('[11 §4] the line of units $units is `$line`', async ({ units, line }) => {
    const { owner, t } = await matched();
    owner.script.answer = (unitId) => (units[unitId - 1] === 'online' ? undefined : TIMEOUT);
    owner.script.health = (unitId) => healthy(units[(unitId ?? 0) - 1] ?? 'unknown');

    for (const [index] of units.entries()) await read(t, index + 1);

    expect(units.map((_, index) => t.health(index + 1).state)).toEqual(units);
    expect(t.health().state).toBe(line);
  });
});

describe('two facades of one instance on one driverId', () => {
  /** Two open facades; the second is opened after the first has its result. */
  async function pair() {
    const ctx = fakeContext();
    const owner = makeOwner(ctx);
    owner.kit.attach();
    const first = relay(ctx);
    const second = relay(ctx);
    await first.open();
    await settle(owner.ctx, ctx);
    await second.open();
    await settle(owner.ctx, ctx);
    return { ctx, owner, first, second };
  }

  it('[11 §4] both follow the target', async () => {
    const { ctx, owner, first, second } = await pair();

    owner.bind();
    await settle(owner.ctx, ctx);
    expect(await read(first)).toEqual(OK);
    expect(await read(second)).toEqual(OK);

    owner.kit.unbindDevice(tail('raw'));
    await settle(owner.ctx, ctx);
    expect(await read(first)).toMatchObject({ kind: 'unreachable' });
    expect(await read(second)).toMatchObject({ kind: 'unreachable' });
  });

  it('[11 §4] closing one of them leaves the other following', async () => {
    const { ctx, owner, first, second } = await pair();

    await first.close();
    owner.bind();
    await settle(owner.ctx, ctx);

    expect(await read(first)).toMatchObject({ kind: 'unreachable' });
    expect(await read(second)).toEqual(OK);

    owner.kit.unbindDevice(tail('raw'));
    await settle(owner.ctx, ctx);
    expect(await read(second)).toMatchObject({ kind: 'unreachable' });

    await second.close();
    expect(ctx.messaging.listSubscriptions()).toEqual([]);
  });
});
