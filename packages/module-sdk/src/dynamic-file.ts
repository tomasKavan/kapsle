import type { Entry } from './entry.js';

/** The dynamic config file, or a candidate for it (03 §2.2). */
export type DynamicFile = {
  revision: number;
  drivers: Record<string, Entry>;
  apis: Record<string, Entry>;
};
