import type { Issue, LocalizedText, Value } from '@kapsle/module-sdk';

/** One instance of an app that is not `fixed` (34-02-03 §10.1). */
export interface AppInstance {
  /** The id of an `inspector-app`. */
  readonly app: string;
  readonly label: LocalizedText;
  readonly config: Value;
  /** Added on read, never stored. Absent when there are none. */
  readonly issues?: readonly Issue[];
}

/** The value of `$ext.inspector.shared.apps`, by instance id (34-02-03 §10.1). */
export type AppInstances = Readonly<Record<string, AppInstance>>;
