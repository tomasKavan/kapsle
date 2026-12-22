/** The members of a plain object; anything else has no wire form. */
export function membersOf(value: unknown): ReadonlyMap<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype === Object.prototype || prototype === null) {
      return new Map<string, unknown>(Object.entries(value));
    }
  }
  throw new Error('not a plain object');
}
