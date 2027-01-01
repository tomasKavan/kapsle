import { mbpollCommand, type MbpollTarget, type MbpollType } from './dut-commands.js';
import type { EndCommands } from './end-commands.js';
import { nameParts } from './name-parts.js';
import type { Name } from './name.js';
import { parseNumber } from './parse-number.js';

/** Added to the channel, it is the coil of a digital input (test-rig/02 §3.2). */
const DI_OFFSET: Readonly<Record<Name, number>> = { 'IE.02': 4, 'IE.03': 12 };

/** The only extension with analog channels. */
const WITH_ANALOG: Name = 'IE.02';

/** 4000 is 10 V (test-rig/02 §3.2). */
const STEPS_PER_VOLT = 400;

/**
 * The commands for an end of IE.02 or IE.03; `undefined` when test-rig/02 §3.2 has no register for
 * it.
 *
 * @param line the serial device, as in `rig.yaml`
 */
export function extensionCommands(line: string, end: Name): EndCommands | undefined {
  const { component, signal, number } = nameParts(end);
  const n = Number(number);
  const diOffset = DI_OFFSET[component];
  if (diOffset === undefined) return undefined;

  // The number of the component is the unit (test-rig/02 §1.1).
  const unit = Number(component.slice(-2));
  const target = (type: MbpollType, address: number): MbpollTarget => ({
    line,
    unit,
    type,
    address,
  });
  const at = (place: MbpollTarget, scale = 1): EndCommands => ({
    read: mbpollCommand(place),
    write: (value) => mbpollCommand(place, Math.round(value * scale)),
    parse: parseMbpoll,
  });

  if (signal === 'RO') return at(target('coil', n - 1));
  if (signal === 'DI') return at(target('coil', n + diOffset));
  if (component !== WITH_ANALOG) return undefined;
  if (signal === 'AO') return at(target('holding', n + 1), STEPS_PER_VOLT);
  if (signal !== 'AI') return undefined;
  const setMode = mbpollCommand(target('holding', n + 1018), 1);
  return { ...at(target('holding-float', 2 * n + 4)), setMode };
}

/** The value has a line of its own, after its address: `[13]: 1`. */
function parseMbpoll(stdout: string): number | undefined {
  const [, value = ''] = /^\[\d+\]:\s+(\S+)/m.exec(stdout) ?? [];
  return parseNumber(value);
}
