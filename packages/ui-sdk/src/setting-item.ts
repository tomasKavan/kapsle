import type { LocalizedText, Value, ValueSchema } from '@kapsle/client';

import type { ExtensionHost } from './extension-host.js';

/** An item an extension adds to the gear menu. The host keeps its value (34-02-03 §4). */
export interface SettingItem {
  readonly key: string;
  readonly label: LocalizedText;
  /** The host draws the control from it. */
  readonly type: ValueSchema;
  readonly default: Value;
  /** Runs on a change and at startup. */
  apply(value: Value, host: ExtensionHost): void;
}
