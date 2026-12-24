/** The body of a stub (#215). Taking the stub's parameters marks them as used. */
export function notImplemented(...args: unknown[]): never {
  throw new Error('NotImplemented', { cause: args });
}
