import type { Logger } from '@kapsle/module-sdk';

/** Where the SPA logs: `console` in a browser. */
export type SpaLog = Pick<Logger, 'warn' | 'error'>;
