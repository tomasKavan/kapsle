import type { ConfigReading } from '@kapsle/module-sdk';

/** Whether a configured `ws` api names `main`, running or not (03 §6.2). */
export function wsSeesMain(config: ConfigReading): boolean {
  throw new Error(`NotImplemented: wsSeesMain at revision ${String(config.revision)}`);
}
