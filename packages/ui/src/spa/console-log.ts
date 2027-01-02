import type { SpaLog } from './spa-log.js';

/** The log of the page: the console of the browser. */
export const consoleLog: SpaLog = {
  warn(msg, fields) {
    console.warn(...[msg, fields].filter((part) => part !== undefined));
  },
  error(msg, err, fields) {
    console.error(...[msg, err, fields].filter((part) => part !== undefined));
  },
};
