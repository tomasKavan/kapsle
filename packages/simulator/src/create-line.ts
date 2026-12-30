import type { Accept, Line } from './line.js';
import { createSerialLine } from './serial-line.js';
import { createTcpLine } from './tcp-line.js';

export function createLine(transport: 'tcp' | 'serial', accept: Accept): Line {
  return transport === 'serial' ? createSerialLine(accept) : createTcpLine(accept);
}
