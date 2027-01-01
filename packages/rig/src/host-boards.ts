import type { Name } from './name.js';

/** The boards the host moves itself: the Unipi 1.1 and two EMO-R8 (test-rig/01 §1.2, §1.3). */
export const HOST_BOARDS: readonly Name[] = ['MC.01', 'IE.01', 'IE.05'];

/** Each board has 8 relays. */
export const HOST_RELAYS: readonly Name[] = HOST_BOARDS.flatMap((board) =>
  Array.from({ length: 8 }, (_, i) => `${board}.RO.0${String(i + 1)}`),
);

/** One input of the analog chip of the host (test-rig/02 §2). */
export const HOST_ANALOG_IN: Name = 'MC.01.AI.01';

/** The only analog output of the host. */
export const HOST_ANALOG_OUT: Name = 'MC.01.AO.01';
