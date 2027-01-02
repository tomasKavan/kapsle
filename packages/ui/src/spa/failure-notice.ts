import type { NotificationSpec } from '@kapsle/ui-sdk';

import type { PluginEntry } from '../plugin-list.js';
import { errorText } from './error-text.js';

/** The notice about a plugin that failed (34-02-03 §11). */
export function failureNotice(
  { id, package: packageName }: PluginEntry,
  error: unknown,
): NotificationSpec {
  return {
    mode: 'sticky',
    tone: 'error',
    title: { en: `The plugin ${id} failed` },
    body: { en: `${packageName}: ${errorText(error)}` },
  };
}
