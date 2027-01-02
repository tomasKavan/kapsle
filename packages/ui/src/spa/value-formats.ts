import { checkValue, type LocalizedText, type Value, type ValueSchema } from '@kapsle/client';
import { z } from 'zod';

const wire = z.custom<Value>();

const ofFormat = <T>(format: 'text' | 'schema'): z.ZodType<T> =>
  z.custom<T>(
    (value) => checkValue({ type: 'primitive', format }, wire.parse(value)).length === 0,
    `not a ${format}`,
  );

/** A `LocalizedText` (06 §4). */
export const localizedText: z.ZodType<LocalizedText> = ofFormat('text');

/** A `ValueSchema` (06 §4). */
export const valueSchema: z.ZodType<ValueSchema> = ofFormat('schema');
