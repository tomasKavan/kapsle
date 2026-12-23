import type { LocalizedText } from '@kapsle/module-sdk';
import { z } from 'zod';

/** A `LocalizedText` read from outside: a string, or a record of strings with `en`. */
export const localizedText: z.ZodType<LocalizedText> = z.union([
  z.string(),
  z.object({ en: z.string() }).catchall(z.string()),
]);
