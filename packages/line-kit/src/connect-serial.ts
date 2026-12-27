import { readSync } from 'node:fs';
import type { Logger } from '@kapsle/module-sdk';
import { DarwinPortBinding, LinuxPortBinding } from '@serialport/bindings-cpp';
import { SerialPort } from 'serialport';

import type { LineLink, LineLinkEvents, LineLinkResult } from './line-link.js';
import type { LineTransportConfig } from './line-transport-config.js';

type SerialConfig = Extract<LineTransportConfig, { kind: 'serial' }>;
type Binding = DarwinPortBinding | LinuxPortBinding;

const READ_BYTES = 4096;

/** Runs a callback-style call of `SerialPort` as a promise. */
function done(call: (callback: (error: Error | null | undefined) => void) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    call((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function isNoData(reason: unknown): boolean {
  return reason instanceof Error && 'code' in reason && reason.code === 'EAGAIN';
}

/**
 * Reads the port on the JS thread, never through the stream of `SerialPort`: that reads on a worker
 * thread, so bytes taken before a `flush()` could still arrive after it (13 §2).
 */
function read(port: SerialPort, binding: Binding, events: LineLinkEvents): void {
  const buffer = Buffer.alloc(READ_BYTES);
  const wait = (): void => {
    binding.poller.once('readable', readable);
  };
  const readable = (error: Error | null): void => {
    const { fd } = binding;
    // Also called when `close` cancels the poller.
    if (error || !port.isOpen || fd === null) {
      events.onLost(error?.message ?? 'the port closed');
      return;
    }
    let count: number;
    try {
      count = readSync(fd, buffer);
    } catch (reason) {
      if (isNoData(reason)) wait();
      else events.onLost(String(reason));
      return;
    }
    if (count === 0) {
      events.onLost('the port hung up');
      return;
    }
    const bytes = Buffer.from(buffer.subarray(0, count));
    // Before the delivery: a consumer may close the line from its callback.
    wait();
    events.onData(bytes);
  };
  wait();
}

function linkOf(port: SerialPort, binding: Binding, log: Logger): LineLink {
  // Writes and flushes run one after another: the flush of the OS also drops unsent output.
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = (step: () => Promise<void>): Promise<void> => {
    const result = tail.then(() => {
      // A closed `SerialPort` would hold the call until it opens again.
      if (!port.isOpen) throw new Error('the port is closed');
      return step();
    });
    // The caller gets the failure from `result`; the next one runs either way.
    const settled = (): null => null;
    tail = result.then(settled, settled);
    return result;
  };

  return {
    start(events) {
      port.on('error', (error) => {
        events.onLost(error.message);
      });
      read(port, binding, events);
    },
    write(bytes) {
      const copy = Buffer.from(bytes);
      return inTurn(async () => {
        await done((callback) => {
          port.write(copy, callback);
        });
        await done((callback) => {
          port.drain(callback);
        });
      });
    },
    flush: () =>
      inTurn(() =>
        done((callback) => {
          port.flush(callback);
        }),
      ),
    async close() {
      if (!port.isOpen) return;
      await done((callback) => {
        port.close(callback);
      }).catch((reason: unknown) => {
        log.debug('closing the serial port failed', { detail: String(reason) });
      });
    },
  };
}

/** One attempt to open a serial port. It cannot be given up: a late link is the caller's to close. */
export async function connectSerial(config: SerialConfig, log: Logger): Promise<LineLinkResult> {
  let port: SerialPort;
  try {
    port = new SerialPort({
      path: config.path,
      baudRate: config.baudRate,
      dataBits: config.dataBits ?? 8,
      stopBits: config.stopBits ?? 1,
      parity: config.parity ?? 'none',
      autoOpen: false,
    });
    await done((callback) => {
      port.open(callback);
    });
  } catch (reason) {
    return { ok: false, detail: String(reason) };
  }
  const binding = port.port;
  if (!(binding instanceof LinuxPortBinding || binding instanceof DarwinPortBinding)) {
    port.close();
    return { ok: false, detail: 'serial ports are supported on Linux and macOS only' };
  }
  // A converter may take its power from DTR (13 §3).
  await done((callback) => {
    port.set({ dtr: true }, callback);
  }).catch((reason: unknown) => {
    // A port without control lines, such as a pty, opens the same.
    log.debug('DTR not set', { path: config.path, detail: String(reason) });
  });
  return { ok: true, link: linkOf(port, binding, log) };
}
