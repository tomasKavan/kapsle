import { checkValue, schemaMembers } from '@kapsle/module-sdk';
import type {
  Configurable,
  DriverId,
  Issue,
  NestedPlugin,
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

/** What checking the `Values.plugin`s of a config finds; paths start in that config. */
interface FoundRefs extends Found {
  /** Those of the config itself, not the ones nested deeper (04 §8). */
  readonly nested: NestedPlugin[];
}

const nothing = (): Found => ({ issues: [], declaredLinks: [], resources: [] });
const noRefs = (): FoundRefs => ({ ...nothing(), nested: [] });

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
  const refs = await checkRefs(schema, body, [], registry, decodable);
  add(found, { ...refs, issues: refs.issues.map(under) });
  if (found.issues.length > 0 || !decodable) return { ...found, config: undefined };

  const config = deepFreeze(codec.decode(body));
  found.issues.push(...(plugin.rules?.(config, refs.nested) ?? []).map(under));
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

/** Every `Values.plugin` inside `value`, which is at `path` in its config. */
async function checkRefs(
  schema: ValueSchema,
  value: Value,
  path: Issue['path'],
  registry: PluginRegistry,
  decodable: boolean,
): Promise<FoundRefs> {
  if (schema.type === 'struct' && schema.plugin !== undefined) {
    return checkRef(schema.plugin.kind, value, path, registry, decodable);
  }
  const found = noRefs();
  for (const [key, member, inner] of schemaMembers(schema, value)) {
    const more = await checkRefs(member, inner, [...path, key], registry, decodable);
    add(found, more);
    found.nested.push(...more.nested);
  }
  return found;
}

async function checkRef(
  kind: string,
  ref: Value,
  path: Issue['path'],
  registry: PluginRegistry,
  decodable: boolean,
): Promise<FoundRefs> {
  if (!isMapping(ref)) return noRefs();
  const { use, config } = ref;
  if (typeof use !== 'string') return noRefs();
  const loaded = await loadPlugin(registry, kind, use, [...path, 'use']);
  if (!loaded.ok) return { ...noRefs(), issues: [loaded.issue] };
  const { plugin } = loaded;
  // left out is `{}` (04 §8)
  const body = config === undefined ? {} : config;
  const found = await checkPlugin(plugin, body, [...path, 'config'], registry, decodable);
  return { ...found, nested: [{ path, use, plugin }] };
}
