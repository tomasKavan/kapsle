import type { LanguageTag, LocalizedText } from '@kapsle/client';
import { resolveText } from '@kapsle/module-sdk';
import type { PageAction, PageHost } from '@kapsle/ui-sdk';
import { computed, type ShallowRef } from 'vue';

import { appsOf } from './apps-of.js';
import type { FrameShell } from './frame-shell.js';
import type { HostBanner, HostBanners } from './host-banner.js';
import { itemAt, menuOf, type MenuGroup, type MenuItem } from './menu.js';
import type { FollowedNode, NodeFacts } from './node-facts.js';
import { pageHeaderOf, type PageHeader } from './page-header.js';
import { phoneBarOf, type PhoneBarEntry } from './phone-bar.js';
import type { ShownBanner } from './shown-banner.js';
import type { Inspector } from './start.js';

/** A page action with its label in the language of the user. */
export type ShownAction = Omit<PageAction, 'label'> & { readonly label: string };

/** What the frame shows now. */
export interface FrameContent {
  readonly menu: readonly MenuGroup[];
  readonly current: MenuItem | undefined;
  readonly phoneBar: readonly PhoneBarEntry[];
  readonly header: Omit<PageHeader, 'actions'> & { readonly actions: readonly ShownAction[] };
  readonly hostBanner: ShownBanner | undefined;
  readonly pageBanner: ShownBanner | undefined;
  readonly node: NodeFacts;
  /** Without it the controls of the page are disabled (34 §3). */
  readonly isLive: boolean;
}

/** The running Inspector with what the frame follows of it. */
export interface FollowedInspector {
  readonly inspector: Pick<Inspector, 'plugins' | 'instances' | 'modules'>;
  readonly node: FollowedNode;
  readonly banners: HostBanners;
}

export interface FrameSources {
  readonly shell: Pick<FrameShell, 'menuLabels' | 'notifications' | 'page'>;
  /** `undefined` until the Inspector started: the menu is empty then. */
  readonly followed: Readonly<ShallowRef<FollowedInspector | undefined>>;
  /** The preferred one first. */
  readonly languages: readonly LanguageTag[];
  /** Reactive. The path of the router. */
  path(): string;
}

/** @returns reactive: a render that calls it runs again when the content changes */
export function createFrameContent(sources: FrameSources): () => FrameContent {
  const { shell, followed, languages } = sources;
  const t = (text: LocalizedText): string => resolveText(text, languages);
  const shown = (action: PageAction): ShownAction => ({ ...action, label: t(action.label) });

  const ofHost = (banner: HostBanner): ShownBanner => {
    const shownText = { tone: banner.tone, text: t(banner.text) };
    if (banner.kind === 'no-auth') {
      const { label, to } = banner.action;
      return { ...shownText, action: { kind: 'link', label: t(label), to } };
    }
    if (banner.action === undefined) return shownText;
    return {
      ...shownText,
      action: { ...banner.action, kind: 'run', label: t(banner.action.label) },
    };
  };
  const ofPage = ({ tone, text, action }: Parameters<PageHost['banner']>[0]): ShownBanner => ({
    tone,
    text: t(text),
    ...(action === undefined ? {} : { action: { ...shown(action), kind: 'run' } }),
  });

  const menu = computed(() => {
    const inspector = followed.value?.inspector;
    if (inspector === undefined) return [];
    return menuOf({
      apps: appsOf(inspector.plugins),
      instances: inspector.instances.value,
      labels: shell.menuLabels.value,
      notifications: shell.notifications.center.value,
      failedApps: inspector.modules.failedApps.value,
      languages,
    });
  });
  const phoneBar = computed(() => phoneBarOf(menu.value));
  const current = computed(() => itemAt(menu.value, sources.path()));
  const header = computed(() => {
    const place = { item: current.value, path: sources.path() };
    const { actions, ...rest } = pageHeaderOf(shell.page.value, place, t);
    return { ...rest, actions: actions.map(shown) };
  });

  return () => {
    const hostBanner = followed.value?.banners.banner.value;
    const pageBanner = shell.page.value.banner;
    return {
      menu: menu.value,
      current: current.value,
      phoneBar: phoneBar.value,
      header: header.value,
      hostBanner: hostBanner && ofHost(hostBanner),
      pageBanner: pageBanner && ofPage(pageBanner),
      node: followed.value?.node.facts.value ?? {},
      isLive: followed.value?.node.isLive.value ?? false,
    };
  };
}
