import type { LocalizedText } from '@kapsle/client';
import type { Privilege } from '@kapsle/module-sdk';

/** Why a control is limited (34-02-02 §9.2, 09 §3.2). */
export type Gate =
  | { readonly kind: 'privilege'; readonly privilege: Exclude<Privilege, 'view'> }
  | { readonly kind: 'pin' }
  | { readonly kind: 'mutates' }
  | { readonly kind: 'read-only' };

/** What a gating marker shows. */
export interface GateLook {
  /** A name from the icon set of the host. */
  readonly icon: string;
  readonly text: LocalizedText;
}

/** The icon and the words of a gate: a lock and "needs manage". */
export function gateLook(gate: Gate): GateLook {
  switch (gate.kind) {
    case 'privilege':
      return { icon: 'lock', text: { en: `needs ${gate.privilege}` } };
    case 'pin':
      return { icon: 'key', text: { en: 'needs PIN' } };
    case 'mutates':
      return { icon: 'zap', text: { en: 'mutates' } };
    case 'read-only':
      return { icon: 'eye', text: { en: 'read-only' } };
  }
}
