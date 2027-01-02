import type { MenuGroup, MenuItem } from './menu.js';

/** An entry of the bottom bar: an item of the menu, or a sheet with groups of it. */
export type PhoneBarEntry =
  | { readonly kind: 'item'; readonly item: MenuItem }
  | {
      readonly kind: 'sheet';
      readonly id: 'apps' | 'more';
      /** Whole groups, also with an item the bar shows itself. */
      readonly groups: readonly MenuGroup[];
    };

/**
 * The bottom bar of a phone (34-02-01 §4.2). An app that is not in the menu is not in the bar; More
 * is always the last entry.
 */
export function phoneBarOf(menu: readonly MenuGroup[]): readonly PhoneBarEntry[] {
  throw new Error(`NotImplemented: phoneBarOf ${String(menu.length)} groups`);
}
