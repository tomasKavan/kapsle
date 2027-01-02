import type { MenuGroupId } from './menu.js';

/** The headings of the menu groups (34-02-01 §4.1). */
export const menuGroupLabels: Readonly<Record<MenuGroupId, string | undefined>> = {
  main: undefined,
  apps: 'Apps',
  manage: 'Manage',
  diagnose: 'Diagnose',
};
