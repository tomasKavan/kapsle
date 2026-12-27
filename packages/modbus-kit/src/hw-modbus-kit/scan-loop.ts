import type { ResolvedBlock } from '@kapsle/hw-definitions';
import {
  millis,
  scheduleRepeating,
  type CallOutcome,
  type Clock,
  type Logger,
  type Millis,
  type RepeatingTask,
} from '@kapsle/module-sdk';

import type { ModbusExceptionKind } from '../modbus-exception-kind.js';
import type { ModbusTransport } from '../modbus-transport.js';
import type { DefaultScanCache } from './default-scan-cache.js';
import type { RateTable } from './rate-table.js';

export interface ScheduledBlock {
  readonly block: ResolvedBlock;
  readonly rate: Millis;
}

/**
 * Every block with the period of its rate.
 *
 * @throws Error when a block names a rate `rates` does not have
 */
export function scheduleOf(
  blocks: readonly ResolvedBlock[],
  rates: RateTable,
): readonly ScheduledBlock[] {
  return blocks.map((block) => {
    const rate: Millis | undefined = rates[block.rate];
    if (rate === undefined) throw new Error(`block "${block.id}": unknown rate "${block.rate}"`);
    return { block, rate };
  });
}

/**
 * Reads every block at its rate into `cache` (12 §9). Returns `stop()`.
 * A read that rejects is logged and counts as a failed scan.
 *
 * @param onScan after every scan, good or failed; `changed` is what the cache answered
 */
export function startScanLoop(
  tx: ModbusTransport,
  unitId: number,
  scheduled: readonly ScheduledBlock[],
  cache: DefaultScanCache,
  clock: Clock,
  log: Logger,
  onScan: (block: ResolvedBlock, changed: boolean) => void,
): () => void {
  const shortest = Math.min(...scheduled.map(({ rate }) => rate));
  const stopped = new AbortController();
  const tasks: RepeatingTask[] = [];

  const start = async (block: ResolvedBlock, rate: Millis, delay: Millis): Promise<void> => {
    try {
      await clock.sleep(delay, stopped.signal);
    } catch (error) {
      // `stop()` rejects the sleep; anything else is a bug.
      if (stopped.signal.aborted) return;
      throw error;
    }

    // The schedule does not know of the first run, so the guard against overlap is here.
    let reading = false;
    const scan = async (): Promise<void> => {
      if (reading) return;
      reading = true;
      try {
        const read = await readBlock(tx, unitId, block).catch((error: unknown) => {
          log.error('a block read rejected', error, { block: block.id });
          return undefined;
        });
        if (stopped.signal.aborted) return;
        const changed =
          read?.ok === true
            ? cache.updateFromScan(block, read.result)
            : cache.markScanFailed(block.id);
        onScan(block, changed);
      } catch (error) {
        log.error('a scan was not processed', error, { block: block.id });
      } finally {
        reading = false;
      }
    };
    tasks.push(scheduleRepeating(clock, rate, 'skip', scan));
    await scan();
  };

  scheduled.forEach(({ block, rate }, i) => {
    void start(block, rate, millis((i * shortest) / scheduled.length));
  });

  return () => {
    stopped.abort();
    for (const task of tasks) task.stop();
  };
}

function readBlock(
  tx: ModbusTransport,
  unitId: number,
  { type, start, count }: ResolvedBlock,
): Promise<CallOutcome<number[] | boolean[], ModbusExceptionKind>> {
  const request = { unitId, address: start, count };
  switch (type) {
    case 'coil':
      return tx.readCoils(request);
    case 'discreteInput':
      return tx.readDiscreteInputs(request);
    case 'holdingReg':
      return tx.readHoldingRegisters(request);
    case 'inputReg':
      return tx.readInputRegisters(request);
  }
}
