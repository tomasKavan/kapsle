import type { Environment } from '../environment.js';

/** The environment this process was started with. */
export function processEnvironment(): Environment {
  return process.env;
}
