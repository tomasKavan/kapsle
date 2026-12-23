/** A handler throws it to answer `bad-payload` (09 §3.6). */
export class RejectedPayload extends Error {
  readonly detail: string;

  constructor(detail: string) {
    super(detail);
    this.name = 'RejectedPayload';
    this.detail = detail;
  }
}
