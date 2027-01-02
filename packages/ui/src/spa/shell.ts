import type { ExtensionHost, InspectorHost, LocalizedText, PageHost } from '@kapsle/ui-sdk';

/** What the Inspector draws around the modules, as their hosts reach it (34-02-03 §5). */
export interface Shell {
  readonly notify: InspectorHost['notify'];
  readonly confirm: InspectorHost['confirm'];
  readonly askProof: ExtensionHost['askProof'];
  /** @param namespace of the app instance the menu item belongs to */
  setMenuLabel(namespace: string, text: LocalizedText): void;
  /** The page of one mounted view. `close` takes away what the view put on it. */
  openPage(): { readonly page: PageHost; close(): void };
}
