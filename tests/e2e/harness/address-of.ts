import type { Name } from '@kapsle/rig';

/** An end of a controller under test: section, then channel. */
const CONTROLLER_END =
  /^MC\.0(?:2|3)\.(?<signal>DI|DO|RO|AI|AO)\.(?<section>[1-9])(?<channel>[1-9]\d?)$/;
/** An end of an extension. IE.01 and IE.05 are boards of the host (test-rig/02 §2). */
const EXTENSION_END =
  /^IE\.(?!01|05)(?<unit>\d\d)\.(?<signal>DI|DO|RO|AI|AO|1W)\.(?<channel>\d\d)$/;

/**
 * The address in `kapsle` of a name printed on the rig, by the table of test-rig/02 §1.1:
 * `MC.02.RO.21` is `PLC:2.unipi.ro.01`. Throws for a text that is no name, a name of the host and a
 * name without an address; the error holds the name. It does not say that the rig has such a part.
 */
export function addressOf(name: Name): string {
  if (name === 'IA.01') return 'AIR:1';

  const controller = CONTROLLER_END.exec(name)?.groups;
  if (controller !== undefined) {
    const { signal = '', section = '', channel = '' } = controller;
    return `PLC:${section}.unipi.${signal.toLowerCase()}.${channel.padStart(2, '0')}`;
  }

  const extension = EXTENSION_END.exec(name)?.groups;
  if (extension !== undefined) {
    const { unit, signal = '', channel = '' } = extension;
    const field = signal === '1W' ? 'sensor.temp' : `unipi.${signal.toLowerCase()}`;
    return `EXT:${String(Number(unit))}.${field}.${channel}`;
  }

  throw new Error(`no address in kapsle for the name '${name}'`);
}
