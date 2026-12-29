import { z } from 'zod';

/** A byte as two hex digits, as a board code or a family code is written (38 §3.1). */
export const hexByte: z.ZodString = z.string().regex(/^[0-9A-Fa-f]{2}$/);
