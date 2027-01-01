import { HOST_BOARDS } from './host-boards.js';
import { nameParts } from './name-parts.js';
import type { Name } from './name.js';

/** True for an end that the host moves itself. */
export function isOfHost(name: Name): boolean {
  return HOST_BOARDS.includes(nameParts(name).component);
}
