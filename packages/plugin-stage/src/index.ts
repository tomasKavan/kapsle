/**
 * This package's own npm name.
 *
 * Stays because removing a frozen API entry needs a Design issue (06-Pipeline §3).
 */
export const packageName: string = '@kapsle/plugin-stage';

export { tryLock } from './lock.js';
