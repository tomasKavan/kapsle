import type { MenuItem } from './menu.js';
import type { PhoneBarEntry } from './phone-bar.js';

/** The entry of the bottom bar that leads to `item`: its own one, else the first sheet with it. */
export function currentEntry(
  bar: readonly PhoneBarEntry[],
  item: MenuItem | undefined,
): PhoneBarEntry | undefined {
  if (item === undefined) return undefined;
  const isIt = ({ to }: MenuItem): boolean => to === item.to;
  return (
    bar.find((entry) => entry.kind === 'item' && isIt(entry.item)) ??
    bar.find(
      (entry) => entry.kind === 'sheet' && entry.groups.some(({ items }) => items.some(isIt)),
    )
  );
}
