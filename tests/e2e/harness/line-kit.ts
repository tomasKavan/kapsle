import { spawnSync } from 'node:child_process';
import { closeSync, constants, openSync } from 'node:fs';
import { createLineTransport, type LineTransportConfig } from '@kapsle/line-kit';
import type { LineTransportHarness } from '@kapsle/line-kit/testing/contract';
import { millis } from '@kapsle/module-sdk';
import { FakeClock, FakeLogger } from '@kapsle/module-sdk/testing';
import type { Endpoint, RawLine } from '@kapsle/simulator';
import { expect, vi } from 'vitest';

import { startSimulatedRawLine } from './platform-sim.js';

/** Bytes waiting at stdin; Node has no `FIONREAD`. */
const FIONREAD = `
import fcntl, struct, termios
print(struct.unpack('i', fcntl.ioctl(0, termios.FIONREAD, bytes(4)))[0])
`;

/** Blocks until `count` bytes wait in the port `fd`, so no one reads them meanwhile. */
function waitQueued(fd: number, count: number): void {
  for (let look = 0; look < 200; look += 1) {
    const { stdout, stderr, status } = spawnSync('python3', ['-I', '-c', FIONREAD], {
      stdio: [fd, 'pipe', 'pipe'],
      encoding: 'utf8',
    });
    if (status !== 0) throw new Error(`FIONREAD failed: ${stderr}`);
    if (Number(stdout) >= count) return;
  }
  throw new Error(`${String(count)} bytes never waited in the port`);
}

function lineConfig(endpoint: Endpoint): LineTransportConfig {
  return endpoint.kind === 'serial'
    ? { kind: 'serial', path: endpoint.path, baudRate: 115200 }
    : { kind: 'tcp', host: endpoint.host, port: endpoint.port };
}

export interface SimulatedLine extends LineTransportHarness {
  readonly clock: FakeClock;
  readonly log: FakeLogger;
  readonly far: RawLine;
}

/** The real line-kit transport over a raw line of the simulator (basics/03 §1.2.7). */
export async function startSimulatedLine(kind: 'tcp' | 'serial'): Promise<SimulatedLine> {
  const far = await startSimulatedRawLine({ transport: kind });
  const clock = new FakeClock();
  const log = new FakeLogger();
  const line = createLineTransport(lineConfig(far.endpoint), { clock, log });
  // A second handle on the port, to see what waits in it. Before the line locks the port.
  const probe =
    far.endpoint.kind === 'serial'
      ? openSync(far.endpoint.path, constants.O_RDONLY | constants.O_NOCTTY | constants.O_NONBLOCK)
      : undefined;

  /** Moves the clock until `done`, giving real I/O the time to finish in between. */
  async function advanceUntil(done: () => void): Promise<void> {
    await vi.waitFor(
      async () => {
        await clock.advance(millis(100));
        done();
      },
      { interval: 5, timeout: 4000 },
    );
  }

  return {
    kind,
    line,
    clock,
    log,
    far,
    send: (bytes) => {
      far.send(bytes);
    },
    arrive: (bytes) => {
      far.send(bytes);
      if (probe !== undefined) waitQueued(probe, bytes.length);
      return Promise.resolve();
    },
    async received(count) {
      await vi.waitFor(() => {
        expect(far.received.length).toBeGreaterThanOrEqual(count);
      });
      return far.received;
    },
    async drop() {
      await far.drop();
      await vi.waitFor(() => {
        expect(line.health().state).not.toBe('open');
      });
    },
    async restore() {
      await far.restore();
      if (line.health().state !== 'reconnecting') return;
      await advanceUntil(() => {
        expect(line.health().state).toBe('open');
      });
    },
    async retry() {
      const failures = line.health().consecutiveFailures;
      await advanceUntil(() => {
        expect(line.health().consecutiveFailures).toBeGreaterThan(failures);
      });
    },
    async close() {
      await line.close();
      if (probe !== undefined) closeSync(probe);
    },
  };
}
