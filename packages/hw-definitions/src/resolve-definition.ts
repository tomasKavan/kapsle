import type { DeviceType, EndpointType, Issue, OptionalEndpointType } from '@kapsle/module-sdk';

import { deepFreeze } from './deep-freeze.js';
import type { Loaded } from './loaded.js';
import { resolveChannel } from './resolve-channel.js';
import type { ResolvedChannel } from './resolved-channel.js';
import type { ResolvedDefinition } from './resolved-definition.js';
import type { ResolvedFeature } from './resolved-feature.js';
import { ruleIssue } from './rule-issue.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

/**
 * Checks the features against their `DeviceType`s and computes every address (38 §4–§6).
 *
 * @param types keyed by kind
 * @returns new, frozen objects on every call
 */
export function resolveDefinition(
  def: UnresolvedDefinition,
  types: ReadonlyMap<
    string,
    DeviceType<Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>>
  >,
): Loaded<ResolvedDefinition> {
  const issues: Issue[] = [];
  const numbers = new Map<string, number>();
  const features = def.features.map((feature, index): ResolvedFeature => {
    const { kind, group, label, labels } = feature;
    const type = types.get(kind);
    const channels: ResolvedChannel[] = [];
    if (type === undefined) {
      issues.push(ruleIssue(['features', index, 'kind'], 'hw.kind', `No type of kind "${kind}"`));
    } else {
      for (let channel = 0; channel < feature.count; channel++) {
        const nn = (numbers.get(kind) ?? 0) + 1;
        numbers.set(kind, nn);
        const context = { channel, blocks: def.blocks, issues };
        const fields = resolveChannel(context, type, feature, index);
        const text = labels?.[channel] ?? label;
        const named = text === undefined ? {} : { label: text.replaceAll('{n}', String(nn)) };
        channels.push({ nn, ...named, fields });
      }
    }
    return { kind, ...(group === undefined ? {} : { group }), channels };
  });
  if (issues.length > 0) {
    // Every channel of a feature repeats the faults of what is written once.
    const unique = new Map(
      issues.map((each) => [JSON.stringify([each.path, each.code, each.rule]), each]),
    );
    return deepFreeze({ ok: false, issues: [...unique.values()] });
  }
  // The result is frozen, the input is not.
  return deepFreeze({ ok: true, value: { ...structuredClone(def), features } });
}
