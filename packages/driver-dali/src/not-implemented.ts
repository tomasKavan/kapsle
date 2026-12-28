/** The body of a stub of the interface stage (06-Pipeline §1.1). Gone after `build`. */
export function notImplemented(name: string, ...args: readonly unknown[]): never {
  throw new Error(`NotImplemented: ${name}, ${String(args.length)} arguments`);
}
