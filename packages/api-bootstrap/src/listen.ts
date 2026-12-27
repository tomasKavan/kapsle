import type { ConfigReading, EntryView, InstanceInfo } from '@kapsle/module-sdk';

/** The configured `ws` apis that name `main`, running or not (03 §6.2). */
export function wsApisSeeingMain(config: ConfigReading): readonly EntryView[] {
  return Object.values(config.apis).filter(
    ({ entry }) => entry.type === 'ws' && (entry.drivers ?? []).includes('main'),
  );
}

/** What {@link wsSeesMain} reads of an instance. */
export type SeenInstance = Pick<InstanceInfo, 'kind' | 'type' | 'links'>;

/** Whether a `ws` api names `main` in the config, or an instance of one links it (03 §6.2). */
export function wsSeesMain(config: ConfigReading, instances: readonly SeenInstance[]): boolean {
  throw new Error(
    `NotImplemented: wsSeesMain(revision ${String(config.revision)}, ${String(instances.length)} instances)`,
  );
}
