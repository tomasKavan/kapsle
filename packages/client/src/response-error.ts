import type { ErrorKind } from './error-kind.js';

/** The failure a response carries (05 §2). */
export type ResponseError =
  | {
      readonly kind: 'domain-error';
      readonly domainErrorKind: string;
      readonly detail: string;
      readonly info?: unknown;
    }
  | {
      readonly kind: Exclude<ErrorKind, 'domain-error'>;
      readonly detail: string;
      readonly info?: unknown;
    };
