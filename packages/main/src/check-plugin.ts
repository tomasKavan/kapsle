import { checkValue } from '@kapsle/module-sdk';
import type {
  Configurable,
  DriverId,
  Issue,
  PluginRegistry,
  Value,
  ValueSchema,
} from '@kapsle/module-sdk';

import { deepFreeze } from './deep-freeze.js';
import { isMapping } from './mapping.js';
import { ruleIssue } from './rule-issue.js';

/** What checking a config finds. */
interface Found {
  readonly issues: Issue[];
  readonly declaredLinks: DriverId[];
  readonly resources: string[];
}

const nothing = (): Found => ({ issues: [], declaredLinks: [], resources: [] });

function add(to: Found, more: Found): void {
  to.issues.push(...more.issues);
  to.declaredLinks.push(...more.declaredLinks);
  to.resources.push(...more.resources);
}

/**
 * Checks `body` against `plugin.config`, nested `Values.plugin` included, then decodes it and runs
 * `rules` (02 §7 step 4, 04 §8). `config` is decoded only without an issue and with `decodable`.
 *
 * @param path where `body` is, the start of every issue's path
 * @param decodable false when a ref in `body` has no value, which no codec can decode (03 §4)
 */
export async function checkPlugin(
  plugin: Configurable<unknown>,
  body: Value,
  path: Issue['path'],
  registry: PluginRegistry,
  decodable = true,
): Promise<Found & { readonly config: unknown }> {
  const found = nothing();
  const under = (issue: Issue): Issue => ({ ...issue, path: [...path, ...issue.path] });
  const { schema, codec } = plugin.config;
  found.issues.push(...checkValue(schema, body, { limits: 'binding' }).map(under));
  add(found, await checkRefs(schema, body, path, registry, decodable));
  if (found.issues.length > 0 || !decodable) return { ...found, config: undefined };

  const config = deepFreeze(codec.decode(body));
  found.issues.push(...(plugin.rules?.(config) ?? []).map(under));
  if (found.issues.length === 0) {
    found.declaredLinks.push(...(plugin.declaredLinks?.(config).drivers ?? []));
    found.resources.push(...(plugin.declaredResources?.(config) ?? []));
  }
  return { ...found, config };
}

/**
 * Resolves a configurable plugin. No such plugin is `rule` `unknown-type`, one that cannot be used
 * is `rule` `load-failed`, both at `path`.
 */
export async function loadPlugin(
  registry: PluginRegistry,
  kind: string,
  id: string,
  path: Issue['path'],
): Promise<
  | { readonly ok: true; readonly plugin: Configurable<unknown> }
  | { readonly ok: false; readonly issue: Issue }
> {
  if (!registry.has(kind, id)) {
    const issue = ruleIssue(path, 'unknown-type', `There is no ${kind} plugin \`${id}\``);
    return { ok: false, issue };
  }
  try {
    return { ok: true, plugin: await registry.resolve<Configurable<unknown>>(kind, id) };
  } catch (error) {
    const message = `The ${kind} plugin \`${id}\` cannot be used: ${String(error)}`;
    return { ok: false, issue: ruleIssue(path, 'load-failed', message) };
  }
}

type Member = readonly [string | number, ValueSchema, Value];

/** The members of `value` with their schemas; a shape that does not fit is `checkValue`'s issue. */
function membersOf(schema: ValueSchema, value: Value): readonly Member[] {
  switch (schema.type) {
    case 'primitive':
    case 'void':
      return [];
    case 'array':
      return Array.isArray(value)
        ? value.map((item: Value, index): Member => [index, schema.items, item])
        : [];
    case 'record':
      return isMapping(value)
        ? Object.entries(value).map(([key, member]): Member => [key, schema.values, member])
        : [];
    case 'struct':
      if (!isMapping(value)) return [];
      return Object.entries(schema.fields).flatMap(([name, field]): Member[] => {
        const sent = Object.hasOwn(value, name) ? value[name] : undefined;
        // a default is decoded like a sent value, so a ref in it is checked too
        const fallback = field.type === 'void' ? undefined : field.default;
        const member = sent === undefined ? fallback : sent;
        return member === undefined ? [] : [[name, field, member]];
      });
    case 'union': {
      if (!isMapping(value)) return [];
      const tag = value[schema.tag];
      const variant =
        typeof tag === 'string' && Object.hasOwn(schema.variants, tag)
          ? schema.variants[tag]
          : undefined;
      // the variant's members sit beside the tag, at the union's own path
      return variant === undefined ? [] : membersOf(variant, value);
    }
  }
}

/** Every `Values.plugin` inside `value`. */
async function checkRefs(
  schema: ValueSchema,
  value: Value,
  path: Issue['path'],
  registry: PluginRegistry,
  decodable: boolean,
): Promise<Found> {
  if (schema.type === 'struct' && schema.plugin !== undefined) {
    return checkRef(schema.plugin.kind, value, path, registry, decodable);
  }
  const found = nothing();
  for (const [key, member, inner] of membersOf(schema, value)) {
    add(found, await checkRefs(member, inner, [...path, key], registry, decodable));
  }
  return found;
}

async function checkRef(
  kind: string,
  ref: Value,
  path: Issue['path'],
  registry: PluginRegistry,
  decodable: boolean,
): Promise<Found> {
  if (!isMapping(ref)) return nothing();
  const { use, config } = ref;
  if (typeof use !== 'string') return nothing();
  const loaded = await loadPlugin(registry, kind, use, [...path, 'use']);
  if (!loaded.ok) return { ...nothing(), issues: [loaded.issue] };
  // left out is `{}` (04 §8)
  const body = config === undefined ? {} : config;
  return checkPlugin(loaded.plugin, body, [...path, 'config'], registry, decodable);
}
