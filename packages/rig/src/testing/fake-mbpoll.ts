import { parseArgs } from 'node:util';

import type { SshResult } from '../dut-ssh.js';
import type { FakeExtension } from './fake-extension.js';

/**
 * Runs the arguments of an `mbpoll` command.
 *
 * @param line the serial device of the extensions
 * @param extension the extension with this unit, when it has power
 */
export function fakeMbpoll(
  args: readonly string[],
  line: string | undefined,
  extension: (unit: number) => FakeExtension | undefined,
): SshResult {
  const call = parsed(args);
  if (call === undefined) return failed('mbpoll: wrong arguments');
  const { options, device, value } = call;
  const isHeard =
    device === line &&
    options.mode === 'rtu' &&
    options.baud === '19200' &&
    options.parity === 'even';
  const unit = isHeard ? extension(Number(options.unit)) : undefined;
  if (unit === undefined) return failed('failed: Connection timed out');

  const address = Number(options.first);
  if (value !== undefined) {
    const isDone =
      (options.type === '0' && unit.writeCoil(address, Number(value))) ||
      (options.type === '4' && unit.writeHolding(address, Number(value)));
    return isDone ? ok('Written 1 references.') : failed('failed: Illegal data address');
  }

  let answer: number | undefined;
  if (options.type === '0') answer = unit.readCoil(address);
  if (options.type === '4:float') answer = unit.readFloat(address);
  if (answer === undefined) return failed('failed: Illegal data address');
  return ok(
    `-- Polling slave ${String(options.unit)}...\n[${String(address)}]: \t${String(answer)}`,
  );
}

function parsed(args: readonly string[]) {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        mode: { type: 'string', short: 'm' },
        baud: { type: 'string', short: 'b' },
        parity: { type: 'string', short: 'P' },
        unit: { type: 'string', short: 'a' },
        zero: { type: 'boolean', short: '0' },
        once: { type: 'boolean', short: '1' },
        type: { type: 'string', short: 't' },
        first: { type: 'string', short: 'r' },
      },
    });
    const [device, value, ...more] = positionals;
    // Without `-0` the address is another one, and without `-1` the command never ends.
    if (values.zero !== true || values.once !== true || more.length > 0) return undefined;
    return { options: values, device, value };
  } catch {
    // An option that is not in the list; the caller reports it.
    return undefined;
  }
}

/** The form of the output is from memory, not recorded: to check on the rig (#353). */
function ok(text: string): SshResult {
  return { ok: true, stdout: `mbpoll 1.5.2 - ModBus(R) Master Simulator\n\n${text}\n\n` };
}

function failed(stderr: string): SshResult {
  return { ok: false, kind: 'failed', code: 1, stdout: '', stderr };
}
