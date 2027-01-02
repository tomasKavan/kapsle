import type { LocalizedText } from '@kapsle/client';

/** Who raised a notification: the start of its origin, and the menu item it counts on (34-02-01 §8). */
export type NotificationSource =
  /** An app instance, by its namespace: `/apps/acme.solar-board/roof`. */
  | { readonly kind: 'app'; readonly namespace: string }
  /** An `inspector-extension`, which has no menu item. `label` is its `meta.label`. */
  | { readonly kind: 'extension'; readonly label: LocalizedText }
  /** The Inspector itself, about a plugin that failed for example. */
  | { readonly kind: 'host' };
