/** An `onSet` throws it to refuse a write with one of its channel's `errorKinds` (09 §3.6). */
export class DomainRefusal extends Error {
  readonly kind: string;

  constructor(kind: string) {
    super(kind);
    this.name = 'DomainRefusal';
    this.kind = kind;
  }
}
