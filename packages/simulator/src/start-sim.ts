import { loadMap } from './load-map.js';
import { createSerialLine } from './serial-line.js';
import type { Sim } from './sim.js';
import { createSlave, type Slave } from './slave.js';
import { createTcpLine } from './tcp-line.js';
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
  const createLine = serial ? createSerialLine : createTcpLine;
  const line = createLine((frame, send) => {
    slave.receive(frame, send);
  });
  const framing = serial ? 'rtu' : 'mbap';
  const slave: Slave = createSlave({ framing, units, wire: line.wire });
  const endpoint = await line.listen();

  return {
    endpoint,
    unit: (id) => slave.unit(id),
    requests: slave.requests,
    close() {
      slave.close();
      return line.close();
    },
  };
}
