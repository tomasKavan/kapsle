import { z } from 'zod';

import type {
  WrittenAddresses,
  WrittenDerivedTag,
  WrittenFixedTag,
  WrittenTag,
  WrittenValue,
} from './written-value.js';

const natural = z.int().nonnegative();
const positive = z.int().positive();

// A bit of a register.
const bitOffset = z.int().min(0).max(15);

const register = z
  .strictObject({
    addr: natural,
    encoding: z.enum(['bool', 'uint8', 'uint16', 'int16', 'uint32', 'float32']),
    bitOffset: z.exactOptional(bitOffset),
    stride: z.exactOptional(positive),
    bitStride: z.exactOptional(positive),
  })
  .refine((address) => (address.encoding === 'bool') === (address.bitOffset !== undefined), {
    path: ['bitOffset'],
  });

const bit = z.strictObject({ addr: natural, stride: z.exactOptional(positive) });

const spaces = {
  holdingReg: z.exactOptional(register),
  inputReg: z.exactOptional(register),
  coil: z.exactOptional(bit),
  discreteInput: z.exactOptional(bit),
};

const option = z.strictObject({
  code: z.int(),
  variant: z.string(),
  unit: z.exactOptional(z.string()),
  range: z.exactOptional(z.tuple([z.number(), z.number()])),
  channels: z.exactOptional(z.array(positive)),
  conversionTime: z.exactOptional(z.string()),
});

/** The addresses of a value and their `scale`, as written (38 §3.4, §3.5). */
export const valueSchema: z.ZodType<WrittenValue> = z.strictObject({
  ...spaces,
  scale: z.exactOptional(z.number().gt(0)),
});

/** The tag of a union: its addresses and options, as written (38 §4). */
export const tagSchema: z.ZodType<WrittenTag> = z.strictObject({
  ...spaces,
  options: z.array(option),
});

/** The tag of a union without a tag register, as written (38 §4). */
export const fixedTagSchema: z.ZodType<WrittenFixedTag> = z.strictObject({ fixed: z.string() });

/** The tag of a union that follows a value, as written (38 §4). */
export const derivedTagSchema: z.ZodType<WrittenDerivedTag> = z.strictObject({
  zero: z.string(),
  nonZero: z.string(),
});

/** The one address of a `method` field (38 §4). */
export const methodSchema: z.ZodType<WrittenAddresses> = z.union([
  z.strictObject({ holdingReg: register }),
  z.strictObject({ coil: bit }),
]);
