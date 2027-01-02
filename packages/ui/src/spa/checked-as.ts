import { z } from 'zod';

/**
 * Takes what `shape` takes, and gives the value itself as a `T`, not a copy: members `shape` does not
 * name stay, and methods keep their `this`.
 */
export function checkedAs<T>(shape: z.ZodType): z.ZodType<T> {
  return z.custom<T>().superRefine((value, ctx) => {
    for (const { message, path } of shape.safeParse(value).error?.issues ?? []) {
      ctx.addIssue({ code: 'custom', message, path: [...path] });
    }
  });
}
