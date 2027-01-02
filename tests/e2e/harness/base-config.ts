import type { Value } from '@kapsle/client';
import type { DutEntry, DutName } from '@kapsle/rig';

/** The content of `/etc/kapsle/config.yaml`; `configText` writes it. */
export interface RigConfig {
  readonly drivers: Readonly<Record<string, Value>>;
  readonly apis: Readonly<Record<string, Value>>;
}

/** 19200 8E1: the extensions (test-rig/01 §2.4) and the DALI converter (kapsle/18 §6). */
const EVEN_LINE = { baudRate: 19_200, dataBits: 8, parity: 'even', stopBits: 1 };

/**
 * TODO(#353): not confirmed. IA.01 keeps its line settings in software and its manual names no
 * default, so they must be read on the device (test-rig/01 §2.4).
 */
const IA_01_LINE = { baudRate: 19_200, dataBits: 8, parity: 'none', stopBits: 1 };

// From research/appendix/raw-hardware-research.md, the row M527; not checked on the device (#353).
const SL_12 = '/dev/ttymxc1';
const MB_13 = '/dev/ttymxc0';

/**
 * The base configuration of a DUT (test-rig/02 §1.1, §4): everything that is wired to it, and a WS
 * API that is open to everyone on the port `ws` of `rig.yaml`.
 */
export function baseConfigOf(name: DutName, entry: Pick<DutEntry, 'ws' | 'line'>): RigConfig {
  return {
    drivers: {
      PLC: { type: 'onboard', source: 'autogen' },
      ...(name === 'MC.02' ? busesOfMc02(entry.line) : {}),
    },
    apis: {
      ws: {
        type: 'ws',
        drivers: ['*'],
        // the host of the rig is the client
        listen: { host: '0.0.0.0', port: entry.ws },
        extensions: [{ use: 'public' }],
      },
    },
  };
}

/** The text for `dut.writeConfig()`: JSON is YAML too. */
export function configText(config: RigConfig): string {
  return `${JSON.stringify(config, undefined, 2)}\n`;
}

/** MC.03 has nothing on its buses (test-rig/01 §1.3). */
function busesOfMc02(line: string | undefined): RigConfig['drivers'] {
  if (line === undefined) throw new Error('rig.yaml has no `line` for MC.02, the line of EXT');
  return {
    EXT: {
      type: 'modbus-io',
      transport: { kind: 'modbus-rtu', path: line, ...EVEN_LINE },
      devices: [
        { unit: 2, definition: 'modbus/unipi/xs51' },
        { unit: 3, definition: 'modbus/unipi/xs11' },
        { unit: 4, definition: 'modbus/unipi/xg18' },
      ],
    },
    AIR: {
      type: 'modbus-io',
      transport: { kind: 'modbus-rtu', path: MB_13, ...IA_01_LINE },
      devices: [{ unit: 1, definition: 'modbus/unipi/iaq-thc' }],
    },
    OW1: { type: 'onewire', source: 'autogen' },
    DALI1: {
      type: 'dali',
      ctrl: { use: 'dali-foxtron-ASCII' },
      transport: { kind: 'line', line: { kind: 'serial', path: SL_12, ...EVEN_LINE } },
    },
  };
}
