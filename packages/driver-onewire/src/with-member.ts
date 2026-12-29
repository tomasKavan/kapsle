/**
 * `target` with one member replaced; its other methods still run on `target` itself. For reading
 * members only.
 */
export function withMember<T extends object, K extends keyof T>(
  target: T,
  name: K,
  replacement: T[K],
): T {
  // The proxy wraps a copy: over a frozen `target`, JavaScript refuses another value.
  return new Proxy(
    { ...target },
    {
      get: (_, key): unknown => {
        if (key === name) return replacement;
        const member: unknown = Reflect.get(target, key);
        if (typeof member !== 'function') return member;
        return (...args: unknown[]): unknown => Reflect.apply(member, target, args);
      },
    },
  );
}
