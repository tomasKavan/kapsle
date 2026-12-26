import type { LogSourceConfig, SystemConfig } from './system-config.js';

/** 17 §7.1: the built-in source, the daemon's own log. */
export const DAEMON_SOURCE_ID = 'kapsle';

/** Every source, the built-in one first while the daemon writes a log file (17 §7.1). */
export function logSources(
  daemonLogFile: string | undefined,
  config: SystemConfig,
): readonly LogSourceConfig[] {
  const builtIn: LogSourceConfig[] =
    daemonLogFile === undefined
      ? []
      : [{ id: DAEMON_SOURCE_ID, kind: 'file', path: daemonLogFile, parse: 'pino' }];
  return [...builtIn, ...(config.log?.sources ?? [])];
}
