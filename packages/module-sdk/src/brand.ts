/**
 * A `T` that only its own constructor can make (basics/02 §1.1). The brand is a key, not the value of
 * one property, so brands stack: `Brand<Millis, 'Deadline'>` is still a `Millis`.
 */
export type Brand<T, B extends string> = T & { readonly __brand: Readonly<Record<B, true>> };
