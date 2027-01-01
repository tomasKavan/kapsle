import type { Control, Value } from '@kapsle/client';

import type { ExtensionHost } from './extension-host.js';
import type { Proof, ProofRequest } from './proof.js';
import type { SettingItem } from './setting-item.js';
import type { VueComponent } from './vue-component.js';

/** What the browser module of an `inspector-extension` default-exports (34-02-03 §4). */
export interface InspectorExtensionModule {
  /** Adds its members to the client hello. */
  hello?(out: Record<string, Value>): void;
  onControl?(msg: Control, host: ExtensionHost): void;
  onClose?(code: number, host: ExtensionHost): void;
  /** Asks the user for the proof of a request (30 §8.2). */
  proof?(req: ProofRequest, host: ExtensionHost): Promise<Proof>;
  readonly slots?: {
    /** The user item and its whole menu (34-02-01 §9). */
    readonly user?: () => Promise<VueComponent>;
    /** Items of the gear menu. */
    readonly settings?: readonly SettingItem[];
  };
}
