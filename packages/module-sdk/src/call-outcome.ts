/** What a method call resolves with: a success or an expected failure (09 §3.6). */
export type CallOutcome<R, E extends string = never> =
  | { readonly ok: true; readonly result: R }
  | {
      readonly ok: false;
      readonly kind: 'domain-error';
      readonly domainErrorKind: E;
      readonly detail: string;
      readonly info?: unknown;
    }
  | {
      readonly ok: false;
      readonly kind: 'unreachable' | 'timeout';
      readonly detail: string;
      readonly info?: unknown;
    };
