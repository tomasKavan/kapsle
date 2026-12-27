/** An `onSet` throws it when nobody can say whether the write it sent was applied (09 §3.6). */
export class SourceTimeout extends Error {
  readonly detail: string;

  constructor(detail: string) {
    super(detail);
    throw new Error(`NotImplemented: SourceTimeout(${detail})`);
  }
}
