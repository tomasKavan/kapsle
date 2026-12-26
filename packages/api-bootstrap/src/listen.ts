import type { ConfigReading, EntryView } from '@kapsle/module-sdk';

/** The configured `ws` apis that name `main`, running or not (03 §6.2). */
export function wsApisSeeingMain(config: ConfigReading): readonly EntryView[] {
  return Object.values(config.apis).filter(
    ({ entry }) => entry.type === 'ws' && (entry.drivers ?? []).includes('main'),
  );
}

/** Whether a configured `ws` api names `main` (03 §6.2). */
export function wsSeesMain(config: ConfigReading): boolean {
  return wsApisSeeingMain(config).length > 0;
}
