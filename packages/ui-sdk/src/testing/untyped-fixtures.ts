/**
 * Calls a method as a plugin in plain JavaScript does, with an argument its types refuse.
 *
 * @returns what the method returns
 */
export function callUntyped(target: object, method: string, argument: unknown): unknown {
  const found: unknown = Reflect.get(target, method);
  if (typeof found !== 'function') throw new Error(`there is no method "${method}"`);
  return Reflect.apply(found, target, [argument]);
}
