/** Thrown by a stub of the `interface` stage (basics/06 §1.1). */
export class NotImplemented extends Error {
  /** Takes the stub's arguments, so they keep their real names in the API report. */
  constructor(...args: readonly unknown[]) {
    super('not implemented', { cause: args });
    this.name = 'NotImplemented';
  }
}
