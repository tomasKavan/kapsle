import type { InstanceKey } from '@kapsle/module-sdk';

/** The section and the id of a key, the start of its issues' paths. */
export function splitKey(key: InstanceKey): readonly ['drivers' | 'apis', string] {
  const section = key.startsWith('apis.') ? 'apis' : 'drivers';
  return [section, key.slice(section.length + 1)];
}
