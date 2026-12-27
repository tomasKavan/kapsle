/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/line-kit';

export { createLineTransport } from './create-line-transport.js';
export type { LineHealth } from './line-health.js';
export type { LineTransportConfig } from './line-transport-config.js';
export type { LineTransport } from './line-transport.js';
