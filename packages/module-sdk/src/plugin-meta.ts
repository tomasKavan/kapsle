import type { LocalizedText } from '@kapsle/client';

/** How a plugin or a kind is shown to a person (04 §5.1). */
export interface PluginMeta {
  readonly label: LocalizedText;
  /** One or two sentences, for a list or a picker. */
  readonly description?: LocalizedText;
  /** Markdown (06 §4). */
  readonly helpMd?: LocalizedText;
  readonly docsUrl?: string;
}
