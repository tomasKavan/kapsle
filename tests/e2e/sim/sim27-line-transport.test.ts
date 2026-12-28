import { Worker } from 'node:worker_threads';
import type { LineTransportConfig } from '@kapsle/line-kit';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { startSimulatedLine, type SimulatedLine } from '../harness/line-kit.js';
import type { LineWorkerMessage } from '../harness/line-worker.js';
import { startSimulatedRawLine } from '../harness/platform-sim.js';

const config = makeConfig({
  id: 'line-transport',
  title: 'line transport',
  description: 'createLineTransport over the simulated raw lines (13 §7)',
});

const bytes = (text: string): Buffer => Buffer.from(text, 'ascii');

async function start(kind: 'tcp' | 'serial') {
  const h: SimulatedLine = await startSimulatedLine(kind);
  onTestFinished(() => h.close());
  let got = Buffer.alloc(0);
  h.line.onData((chunk) => {
    got = Buffer.concat([got, chunk]);
  });
  return { h, got: () => got };
}

/** One exchange each way: the far end knows the line only once it has heard it. */
async function exchange(h: SimulatedLine, got: () => Buffer, text: string): Promise<void> {
  const before = h.far.received.length;
  await h.line.write(bytes(text));
  await h.received(before + text.length);
  expect(Buffer.from(h.far.received).subarray(before)).toEqual(bytes(text));
  h.send(bytes(text));
  await vi.waitFor(() => {
    expect(got().subarray(-text.length)).toEqual(bytes(text));
  });
}

/** Starts the line of `config` in a real `Worker`, and collects what the worker reports. */
function startInWorker(config: LineTransportConfig) {
  const worker = new Worker(new URL('../harness/line-worker.ts', import.meta.url), {
    workerData: config,
  });
  onTestFinished(async () => {
    await worker.terminate();
  });
  const messages: LineWorkerMessage[] = [];
  const failures: unknown[] = [];
  worker.on('message', (message: LineWorkerMessage) => {
    messages.push(message);
  });
  worker.on('error', (error) => {
    failures.push(error);
  });
  return { messages, failures };
}

/** Starting a thread and loading the packages in it take real time. */
const WAIT = { timeout: 10_000, interval: 10 };

e2e(config, (test) => {
  test('[13 §7] in a worker thread, createLineTransport throws for serial and the process goes on', async () => {
    const far = await startSimulatedRawLine({ transport: 'serial' });
    if (far.endpoint.kind !== 'serial') throw new Error('not a serial line');

    const worker = startInWorker({ kind: 'serial', path: far.endpoint.path, baudRate: 115200 });

    await vi.waitFor(() => {
      expect(worker.messages).toHaveLength(1);
    }, WAIT);
    expect(worker.messages[0]).toMatchObject({ type: 'refused' });
    expect(worker.failures).toEqual([]);
  });

  test('[13 §7] in a worker thread, a tcp line works', async () => {
    const far = await startSimulatedRawLine({ transport: 'tcp' });
    if (far.endpoint.kind !== 'tcp') throw new Error('not a tcp line');
    const { host, port } = far.endpoint;

    const worker = startInWorker({ kind: 'tcp', host, port });
    const got = () =>
      Buffer.concat(
        worker.messages.flatMap((message) => (message.type === 'data' ? [message.bytes] : [])),
      );

    await vi.waitFor(() => {
      expect(worker.failures).toEqual([]);
      expect(worker.messages[0]).toEqual({ type: 'open', state: 'open' });
      expect(Buffer.from(far.received)).toEqual(bytes('ping'));
    }, WAIT);
    far.send(bytes('pong'));
    await vi.waitFor(() => {
      expect(got()).toEqual(bytes('pong'));
    }, WAIT);
  });

  for (const kind of ['tcp', 'serial'] as const) {
    test(`[13 §7] a dropped line is retried and data flows again, over ${kind}`, async () => {
      const { h, got } = await start(kind);
      await h.line.open();
      await exchange(h, got, 'before');

      await h.drop();
      await h.retry();
      await h.retry();
      await h.restore();

      await exchange(h, got, 'after');
    });

    test(`[13 §5] the first failure in a row is one warn, over ${kind}`, async () => {
      const { h } = await start(kind);
      const where =
        h.far.endpoint.kind === 'serial'
          ? h.far.endpoint.path
          : `${h.far.endpoint.host}:${String(h.far.endpoint.port)}`;
      const warns = () => h.log.entries.filter((entry) => entry.level === 'warn');
      await h.drop();

      await h.line.open();
      await h.retry();
      await h.retry();

      expect(warns()).toHaveLength(1);
      expect(JSON.stringify(warns()[0])).toContain(where);

      await h.restore();
      await h.drop();
      await h.retry();
      await h.retry();

      expect(warns()).toHaveLength(2);
    });
  }

  test('[13 §2] flush() on tcp resolves and discards nothing', async () => {
    const { h, got } = await start('tcp');
    await h.line.open();
    await exchange(h, got, 'hello');

    h.send(bytes('kept'));
    await h.line.flush();

    await vi.waitFor(() => {
      expect(got()).toEqual(bytes('hellokept'));
    });
  });
});
