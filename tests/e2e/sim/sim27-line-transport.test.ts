import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { startSimulatedLine, type SimulatedLine } from '../harness/line-kit.js';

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

e2e(config, (test) => {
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
