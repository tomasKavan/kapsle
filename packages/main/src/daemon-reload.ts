import type { Issue } from '@kapsle/module-sdk';

/** How a reload ended (02 §7.1). */
export interface DaemonReload {
  /**
   * `false`: a check of steps 2–5 failed, and every instance and `main:` key is as before. `true`
   * also when an instance failed while the new config was applied.
   */
  readonly ok: boolean;
  /**
   * With `ok: false`, why. With `ok: true`, what is left out of the dynamic file (02 §7), and `rule`
   * `restart-needed` at `['main', 'dynamicConfig']` while that key differs from the one the daemon
   * started with.
   */
  readonly issues: readonly Issue[];
}

export function reloadDaemon(): Promise<DaemonReload> {
  // TODO(#235): reload.
  return Promise.reject(new Error('NotImplemented: Daemon.reload'));
}
