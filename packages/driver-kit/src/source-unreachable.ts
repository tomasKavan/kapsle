/** A handler throws it when a source it does not own cannot take a request (09 §3.6). */
export class SourceUnreachable extends Error {
  readonly detail: string;

  constructor(detail: string) {
    super(detail);
    throw new Error('NotImplemented');
  }
}
