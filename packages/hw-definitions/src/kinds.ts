import { isAbsolute } from 'node:path';
import type { KindDefinition } from '@kapsle/module-sdk';
import { z } from 'zod';

import type { HwDefinition } from './hw-definition.js';
import { localizedText } from './localized-text.js';

const hwDefinition: z.ZodType<HwDefinition> = z.object({
  meta: z.object({
    label: localizedText,
    description: z.exactOptional(localizedText),
    helpMd: z.exactOptional(localizedText),
    docsUrl: z.exactOptional(z.string()),
  }),
  file: z
    .string()
    .min(1)
    .refine((path) => !isAbsolute(path) && !path.split(/[\\/]/).includes('..')),
});

function isHwDefinition(mod: unknown): mod is HwDefinition {
  return hwDefinition.safeParse(mod).success;
}

/** The `hw-definition` kind (38 §2). Its guard throws on a `file` outside the package. */
export const hwDefinitionKind: KindDefinition<HwDefinition> = {
  kind: 'hw-definition',
  meta: { label: { en: 'Hardware definition' } },
  guard: (mod, id) => {
    if (!isHwDefinition(mod)) {
      throw new Error(
        `hw-definition "${id}" must export { meta, file }, with \`file\` a relative path without \`..\``,
      );
    }
    return mod;
  },
};
