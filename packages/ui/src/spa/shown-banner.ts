import type { Tone } from '@kapsle/ui-sdk';

interface ActionText {
  readonly label: string;
  /** A name of the bundled icons. */
  readonly icon?: string;
}

/** A host or a page banner, its texts in the language of the user (34-02-01 §7). */
export interface ShownBanner {
  readonly tone: Tone;
  readonly text: string;
  readonly action?:
    | (ActionText & {
        readonly kind: 'link';
        /** A path of the router. */
        readonly to: string;
      })
    | (ActionText & { readonly kind: 'run'; run(): void });
}
