/** `timeout`: the deadline passed and npm was killed. `npm-failed`: any other failure. */
export type NpmErrorKind = 'npm-failed' | 'timeout';

/** What a failed call of an `NpmRunner` rejects with. */
export class NpmError extends Error {
  readonly kind: NpmErrorKind;

  /** @param message - npm's own message, when it gave one (03 §2.5) */
  constructor(kind: NpmErrorKind, message: string) {
    super(message);
    this.name = 'NpmError';
    this.kind = kind;
  }
}
