/** Plugins with `sensitive` members, held in memory, for the cases of 03 §4. */
import { Values, type Value, type ValueType } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';

import { isMapping, type Mapping } from '../mapping.js';

export const ref = (name: string): Mapping => ({ $secret: name });
export const HIDDEN: Mapping = ref('hidden');
export const STATIC: Mapping = ref('static');

/** The ref a value is, and the check that it is one: never `static` or `hidden`. */
export function refIn(value: Value | undefined): string {
  const name = at(value, '$secret');
  if (typeof name !== 'string' || name === '' || name === 'static' || name === 'hidden') {
    throw new Error(`not a secret ref: ${JSON.stringify(value)}`);
  }
  if (Object.keys(value ?? {}).length !== 1) {
    throw new Error(`more than a ref: ${JSON.stringify(value)}`);
  }
  return name;
}

/** The member of `value` at `path`; `undefined` when there is none. */
export function at(value: Value | undefined, ...path: (string | number)[]): Value | undefined {
  return path.reduce<Value | undefined>((from, key) => {
    if (Array.isArray(from)) {
      const items: readonly Value[] = from;
      return items[Number(key)];
    }
    return isMapping(from) ? from[key] : undefined;
  }, value);
}

const secret = () => Values.optional(Values.string({ sensitive: true }));

const account = Values.struct({ name: Values.string(), password: secret() });

/** The config of the `acme` driver and api. */
const acme = Values.struct({
  host: Values.string({ default: '10.0.0.1' }),
  port: Values.uint16({ default: 502 }),
  password: Values.optional(Values.string({ sensitive: true, maxLength: 16 })),
  key: Values.optional(Values.bytes({ sensitive: true })),
  extra: Values.optional(Values.json()),
  net: Values.optional(Values.struct({ addr: Values.string(), password: secret() })),
  list: Values.optional(Values.array(account)),
  named: Values.optional(Values.record(account)),
  auth: Values.optional(
    Values.union('mode', {
      basic: Values.struct({ user: Values.string(), password: secret() }),
      token: Values.struct({ token: Values.string({ sensitive: true }) }),
    }),
  ),
  part: Values.optional(Values.plugin('part')),
  parts: Values.optional(Values.array(Values.plugin('part'))),
});

const moduleOf = (config: ValueType<unknown>) => ({
  meta: { label: { en: 'Fixture' } },
  config,
  isConfigEqual: () => false,
  createInstance: () => {
    throw new Error('the check creates no instance');
  },
});

/**
 * Drivers `acme`, `acme.lock` (a required password) and `kv-store`, the api `acme`, and the nested
 * kind `part`: `login` and `other-login`. `broken` and `broken-part` fail to load.
 */
export function secretRegistry(): FakePluginRegistry {
  return new FakePluginRegistry()
    .add('driver', 'kv-store', moduleOf(Values.struct({})))
    .add('driver', 'acme', moduleOf(acme))
    .add('api', 'acme', moduleOf(acme))
    .add(
      'driver',
      'acme.lock',
      moduleOf(Values.struct({ password: Values.string({ sensitive: true }) })),
    )
    .addFailing('driver', 'broken', new Error('boom'))
    .add('part', 'login', moduleOf(account))
    .add('part', 'other-login', moduleOf(account))
    .addFailing('part', 'broken-part', new Error('boom'));
}
