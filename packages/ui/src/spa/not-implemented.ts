/** The body of a stub. `args` are what the stub was called with. */
export function notImplemented(name: string, ...args: readonly unknown[]): never {
  throw new Error(`NotImplemented: ${name}`, { cause: args });
}
