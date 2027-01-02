import type { Tone } from '@kapsle/ui-sdk';

import type { MenuGroup, MenuItem } from './menu.js';

/**
 * An entry of the bottom bar: an item of the menu, or a sheet with groups of it. The dot of an item
 * has the tone of its count.
 */
export type PhoneBarEntry =
  | { readonly kind: 'item'; readonly item: MenuItem }
  | {
      readonly kind: 'sheet';
      readonly id: 'apps' | 'more';
      /** Whole groups, also with an item the bar shows itself. */
      readonly groups: readonly MenuGroup[];
      /** Of its dot: the highest of the counts in `groups`. Left out when there is none. */
      readonly tone?: Tone;
    };

/**
 * The bottom bar of a phone (34-02-01 §4.2). An app that is not in the menu is not in the bar; More
 * is always the last entry.
 */
export function phoneBarOf(menu: readonly MenuGroup[]): readonly PhoneBarEntry[] {
  const itemOf = (appId: string): readonly PhoneBarEntry[] =>
    menu
      .flatMap(({ items }) => items)
      .filter(({ to }) => to === `/apps/${appId}`)
      .map((item) => ({ kind: 'item', item }));
  const apps = menu.filter(({ id }) => id === 'apps');

  return [
    ...['overview', 'drivers', 'config'].flatMap(itemOf),
    ...(apps.length > 0 ? [{ kind: 'sheet', id: 'apps', groups: apps } as const] : itemOf('logs')),
    { kind: 'sheet', id: 'more', groups: menu.filter(({ id }) => id !== 'main') },
  ];
}
