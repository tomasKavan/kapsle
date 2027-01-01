import { checkValue, Values, type Issue, type Value, type ValueSchema } from '@kapsle/module-sdk';

import { isMembers } from './is-members.js';
import type { ListedApp } from './plugin-list.js';

// 34-02-03 §10.1
const ID = Values.string({ pattern: '^[A-Za-z0-9_-]+$' });
const INSTANCE = Values.struct({
  app: Values.string(),
  label: Values.text(),
  config: Values.json(),
});

const check = (schema: ValueSchema, value: Value): readonly Issue[] =>
  checkValue(schema, value, { limits: 'binding' });

const appRule = (rule: string, message: string): Issue => ({
  path: ['app'],
  code: 'rule',
  rule,
  message: { en: message },
});

/** The `app` of an instance, when it has one that can be looked up. */
function appOf(instance: Value): string | undefined {
  const app = isMembers(instance) ? instance['app'] : undefined;
  return typeof app === 'string' ? app : undefined;
}

/** @param count how many instances `id` has */
function checkApp(id: string, app: ListedApp | undefined, count: number): readonly Issue[] {
  if (app === undefined) return [appRule('unknown-app', `There is no app \`${id}\``)];
  switch (app.instances) {
    case 'fixed':
      return [appRule('fixed-app', `The app \`${id}\` takes no instances`)];
    case 'single':
      return count > 1 ? [appRule('single-app', `The app \`${id}\` takes one instance only`)] : [];
    case 'multi':
      return [];
  }
}

function checkConfig(instance: Value, app: ListedApp | undefined): readonly Issue[] {
  const config = isMembers(instance) ? instance['config'] : undefined;
  // a missing one is an issue of the shape
  if (config === undefined || app === undefined || app.instances === 'fixed') return [];
  return check(app.config, config).map((issue) => ({ ...issue, path: ['config', ...issue.path] }));
}

/**
 * Checks every instance (34-02-03 §10.1). The `path` of an issue starts at the instance.
 *
 * @param instances by id, as sent or stored, without `issues`
 * @param apps the apps in `plugins` of `plugins.json`, by id
 * @returns the issues by instance id; an instance that passes is not in it
 */
export function checkAppInstances(
  instances: Readonly<Record<string, Value>>,
  apps: ReadonlyMap<string, ListedApp>,
): ReadonlyMap<string, readonly Issue[]> {
  const counts = new Map<string, number>();
  for (const instance of Object.values(instances)) {
    const appId = appOf(instance);
    if (appId !== undefined) counts.set(appId, (counts.get(appId) ?? 0) + 1);
  }

  const found = new Map<string, readonly Issue[]>();
  for (const [id, instance] of Object.entries(instances)) {
    const appId = appOf(instance);
    const app = appId === undefined ? undefined : apps.get(appId);
    const issues = [
      ...check(ID.schema, id),
      ...check(INSTANCE.schema, instance),
      ...(appId === undefined ? [] : checkApp(appId, app, counts.get(appId) ?? 0)),
      ...checkConfig(instance, app),
    ];
    if (issues.length > 0) found.set(id, issues);
  }
  return found;
}
