import { createLine } from './create-line.js';
import { loadMap } from './load-map.js';
import { mbapFrameLength } from './mbap.js';
import { readFrames } from './read-frames.js';
import { rtuFrameLength } from './rtu.js';
import type { Sim } from './sim.js';
import { createSlave, type Slave } from './slave.js';
import { createUnit } from './unit.js';

/**
 * Starts the units on one line (simulator/01 §1, §2). `tcp` listens on `127.0.0.1`, on a free port.
 * `serial` is Modbus RTU on a virtual serial port; it needs `socat`.
 * `map` as in simulator/03 §1; `section` is 1 by default.
 */
export async function startSim(opts: {
  readonly transport: 'tcp' | 'serial';
  readonly units: readonly {
    readonly id: number;
    readonly map: string;
    readonly section?: number;
  }[];
}): Promise<Sim> {
  const units = new Map(opts.units.map((unit) => [unit.id, createUnit(loadMap(unit))]));

  const serial = opts.transport === 'serial';
  const framing = serial ? 'rtu' : 'mbap';
  const line = createLine(
    opts.transport,
    readFrames(serial ? rtuFrameLength : mbapFrameLength, (frame, send) => {
      slave.receive(frame, send);
    }),
  );
  /** Ends a `disconnect` fault. */
  let back: NodeJS.Timeout | undefined;
  const slave: Slave = createSlave({
    framing,
    units,
    wire: {
      send() {
        throw new Error('a reply goes to the client of its request');
      },
      drop(ms) {
        const down = line.drop();
        // A line that cannot come back is a broken simulator: the rejection stays unhandled.
        back = setTimeout(() => void down.then(() => line.restore()), ms);
      },
    },
  });
  const endpoint = await line.listen();

  return {
    endpoint,
    unit: (id) => slave.unit(id),
    addUnit(id, memory) {
      slave.addUnit(id, memory);
    },
    requests: slave.requests,
    close() {
      slave.close();
      clearTimeout(back);
      return line.close();
    },
  };
}
