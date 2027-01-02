import { isDeepStrictEqual } from 'node:util';

import { resolveText, type Issue, type Value } from '@kapsle/module-sdk';

import { checkAppInstances } from './check-app-instances.js';
import { isMembers } from './is-members.js';
import type { ListedApp } from './plugin-list.js';

/** What is special about the value of `$ext.inspector.shared.apps` (34-02-03 §10.1). */
export interface SharedApps {
  /** What may be stored: a client writes back the `issues` it read. */
  withoutIssues(value: Value): Value;
  /** What a client sees of a stored value. */
  withIssues(value: Value): Value;
  /**
   * Why `next` is refused, naming the instance; `undefined` when it is not. An instance that is
   * stored as it is in `next` is not checked. Both are without `issues`.
   */
  refusal(next: Value, stored: Value | undefined): string | undefined;
}

function mapInstances(value: Value, change: (id: string, instance: Value) => Value): Value {
  if (!isMembers(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([id, instance]) => [id, change(id, instance)]),
  );
}

function withoutIssues(value: Value): Value {
  return mapInstances(value, (_id, instance) =>
    isMembers(instance)
      ? Object.fromEntries(Object.entries(instance).filter(([name]) => name !== 'issues'))
      : instance,
  );
}

const textOf = (id: string, { path, message }: Issue): string =>
  [id, ...(path.length === 0 ? [] : [path.join('.')]), resolveText(message, [])].join(': ');

/** @param apps the apps in `plugins` of `plugins.json`, by id */
export function createSharedApps(apps: () => ReadonlyMap<string, ListedApp>): SharedApps {
  return {
    withoutIssues,
    withIssues(value) {
      if (!isMembers(value)) return value;
      const found = checkAppInstances(value, apps());
      return mapInstances(value, (id, instance) => {
        const issues = found.get(id);
        if (issues === undefined || !isMembers(instance)) return instance;
        return { ...instance, issues: issues.map((issue) => ({ ...issue })) };
      });
    },
    refusal(next, stored) {
      if (!isMembers(next)) return 'the value is not an object of instances by id';
      const before = new Map(isMembers(stored) ? Object.entries(stored) : []);
      for (const [id, issues] of checkAppInstances(next, apps())) {
        const [first] = issues;
        const unchanged = before.has(id) && isDeepStrictEqual(before.get(id), next[id]);
        if (first !== undefined && !unchanged) return textOf(id, first);
      }
      return undefined;
    },
  };
}
