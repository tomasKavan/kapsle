/** `target` with one member replaced; its other methods still run on `target` itself. */
export function withMember<T extends object, K extends keyof T>(
  target: T,
  name: K,
  replacement: T[K],
): T {
  return new Proxy(target, {
    get: (real, key): unknown => {
      if (key === name) return replacement;
      const member: unknown = Reflect.get(real, key);
      if (typeof member !== 'function') return member;
      return (...args: unknown[]): unknown => Reflect.apply(member, real, args);
    },
  });
}
