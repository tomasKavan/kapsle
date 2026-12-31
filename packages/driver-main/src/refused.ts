import type { CallOutcome } from '@kapsle/module-sdk';

/** A call that a method answers with one of its `errorKinds` (03 §2.4). */
export type Refused<E extends string> = Extract<
  CallOutcome<never, E>,
  { readonly kind: 'domain-error' }
>;

/** Builds a `Refused`; `info` is for the caller, next to `detail`. */
export function refused<E extends string>(kind: E, detail: string, info?: unknown): Refused<E> {
  return {
    ok: false,
    kind: 'domain-error',
    domainErrorKind: kind,
    detail,
    ...(info !== undefined && { info }),
  };
}
