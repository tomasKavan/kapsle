import { z } from 'zod';

import type { PluginList } from '../plugin-list.js';
import { checkedAs } from './checked-as.js';
import { localizedText, valueSchema } from './value-formats.js';

const byId = { kind: z.literal(['inspector-driver', 'inspector-extension']), for: z.string() };
const byKindAndId = {
  kind: z.literal('inspector-config'),
  for: z.string(),
  forKind: z.string(),
};
const plugin = { id: z.string(), package: z.string() };
const entry = {
  ...plugin,
  version: z.string(),
  meta: z.object({ label: localizedText }),
  module: z.string(),
  styles: z.array(z.string()).optional(),
};
const menu = z.object({ label: localizedText.optional(), icon: z.string() });
const app = z.discriminatedUnion('instances', [
  z.object({ instances: z.literal('fixed'), menu }),
  z.object({ instances: z.literal(['single', 'multi']), config: valueSchema, menu }),
]);

const pluginList = checkedAs<PluginList>(
  z.object({
    build: z.string(),
    plugins: z.array(
      z.discriminatedUnion('kind', [
        z.object({ ...entry, ...byId }),
        z.object({ ...entry, ...byKindAndId }),
        z.object({ ...entry, kind: z.literal('inspector-app'), app }),
      ]),
    ),
    conflicts: z.array(
      z.discriminatedUnion('kind', [
        z.object({ ...plugin, ...byId }),
        z.object({ ...plugin, ...byKindAndId }),
      ]),
    ),
  }),
);

/**
 * The body of `/ui/plugins.json` (34-02-03 §7).
 *
 * @throws when it has a wrong shape
 */
export function parsePluginList(body: unknown): PluginList {
  const parsed = pluginList.safeParse(body);
  if (!parsed.success) throw new Error(`plugins.json: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
