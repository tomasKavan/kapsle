import type { Name } from './name.js';

/** The parts of a name: `MC.01.RO.08.NC` is component `MC.01`, signal `RO`, contact `NC`. */
export interface NameParts {
  readonly component: Name;
  /** Absent in the name of a component. */
  readonly signal: string | undefined;
  /** As written: `08`, or `214` for section 2, channel 14. */
  readonly number: string | undefined;
  readonly contact: string | undefined;
}

/** @param name one that `isName` accepts */
export function nameParts(name: Name): NameParts {
  const [kind, componentNumber, signal, number, contact] = name.split('.');
  return { component: `${String(kind)}.${String(componentNumber)}`, signal, number, contact };
}
