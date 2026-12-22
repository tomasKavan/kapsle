/** The body of a stub. Takes its arguments so that their names stay as declared. */
export function notImplemented(...args: readonly unknown[]): never {
  throw new Error('NotImplemented', { cause: args });
}
