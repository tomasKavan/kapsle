import { isDeepStrictEqual } from 'node:util';
import type { InstanceKey, Issue, PluginRegistry, Value } from '@kapsle/module-sdk';
import { replaceFile } from '@kapsle/plugin-stage';
import { stringify } from 'yaml';

import { deepFreeze } from './deep-freeze.js';
import { mapEntries } from './map-entries.js';
import { mapEntry } from './map-entry.js';
import { isMapping, type Mapping } from './mapping.js';
import { SECRETS_MODE } from './prune-revisions.js';
import { readSecrets } from './read-secrets.js';
import { isSecretRef } from './secret-ref.js';
import type { Secret, Secrets } from './secrets.js';
import { HIDDEN } from './show-entry.js';
import { listRevisions, readStored, revisionPath, secretsPath } from './state-files.js';
import { newSecretRef } from './store-secrets.js';
import { replaceCopy, replaceDynamicFile } from './write-config.js';

export interface MoveSensitiveInput {
  /** Holds the dynamic file, the revision copies and the secrets file. */
  readonly stateDir: string;
  /** The dynamic file as read; `undefined` when there is none or it does not parse. */
  readonly content: Value | undefined;
  /** Tells which members are `sensitive`. */
  readonly registry: PluginRegistry;
}

/**
 * `running`, the dynamic file of the running config, with the refs the move gave its plain values,
 * also in an entry edited since. The move is no edit, so such an entry written back as it was then
 * still compares as that (02 §7.1).
 */
export type FollowMove = (running: Value | undefined) => Promise<Value | undefined>;

/** `content` is what the dynamic file holds now. */
export type MoveSensitive =
  | { readonly ok: true; readonly content: Value | undefined; readonly follow: FollowMove }
  | {
      readonly ok: false;
      readonly kind: 'secrets-unreadable' | 'write-failed' | 'copy-unreadable';
      readonly content: Value | undefined;
      readonly follow: FollowMove;
      /** The revisions whose copy still holds a plain value (03 §2.2). */
      readonly unmoved: readonly number[];
      /**
       * What a hand edit is found against (03 §5.1): the newest copy with its values moved out.
       * Absent while the file itself is not rewritten.
       */
      readonly compare?: { readonly newest: Value | undefined };
      /** Of the first write that failed. */
      readonly error?: unknown;
    };

type SecretVisit = (value: Value, path: Issue['path']) => Value;

interface Copy {
  readonly revision: number;
  readonly content: Mapping;
}

interface MovedCopy extends Copy {
  readonly changed: boolean;
  /** As on disk, it holds a plain value of a `sensitive` member. */
  readonly plain: boolean;
}

/**
 * Moves every plain value of a `sensitive` member to the secrets file, out of the dynamic file and
 * every kept revision copy (03 §4), in the order of 03 §5.2. The same value of the same member gets
 * one ref. No revision is added and a copy keeps its modification time. A value that cannot be
 * stored stays.
 */
export async function moveSensitive(input: MoveSensitiveInput): Promise<MoveSensitive> {
  const { stateDir, registry } = input;
  const content = input.content !== undefined && isMapping(input.content) ? input.content : {};
  const { copies, unreadable } = await readCopies(stateDir);
  const path = secretsPath(stateDir);
  const stored = await readSecrets(path);
  const map = (of: Mapping, visit: (key: InstanceKey) => SecretVisit): Promise<Mapping> =>
    mapEntries(of, (key, entry) =>
      mapEntry(key, entry, registry, { secret: visit(key), undescribed: (value) => value }),
    );

  // the ref a member already has for a value: that of the file first, then of the newest copy
  const known = new Map<string, string>();
  const memberValue = (at: Issue['path'], value: string): string => JSON.stringify([at, value]);
  const had = stored.ok ? stored.secrets : {};
  // the values some copy still holds in plain text
  const plainInCopies = new Set<string>();
  for (const of of [content, ...copies.map((copy) => copy.content).reverse()]) {
    await map(of, (key) => (value, at) => {
      if (!isSecretRef(value)) {
        if (of !== content && typeof value === 'string') plainInCopies.add(memberValue(at, value));
        return value;
      }
      const secret = Object.hasOwn(had, value.$secret) ? had[value.$secret] : undefined;
      if (secret?.owner !== key) return value;
      const id = memberValue(at, secret.value);
      if (!known.has(id)) known.set(id, value.$secret);
      return value;
    });
  }

  const added: Record<string, Secret> = {};
  const refFor = (key: InstanceKey, at: Issue['path'], value: string): Mapping => {
    const id = memberValue(at, value);
    let ref = known.get(id);
    if (ref === undefined) {
      ref = newSecretRef();
      added[ref] = { owner: key, value };
      known.set(id, ref);
    }
    return { $secret: ref };
  };

  // by member, the refs of the file whose value is such a one
  const inFile = new Map<string, Value>();
  const nextContent = await map(content, (key) => (value, at) => {
    // one that cannot be stored stays in the file, with its issue
    if (!isSecretRef(value) && typeof value !== 'string') return value;
    const next = isSecretRef(value) ? value : refFor(key, at, value);
    const held = isSecretRef(value) ? had[value.$secret]?.value : value;
    if (held !== undefined && plainInCopies.has(memberValue(at, held))) {
      inFile.set(JSON.stringify(at), next);
    }
    return next;
  });
  const fileChanged = !isDeepStrictEqual(nextContent, content);

  const moved: MovedCopy[] = [];
  for (const copy of copies) {
    let plain = false;
    const next = await map(copy.content, (key) => (value, at) => {
      if (isSecretRef(value)) {
        // the copy of the current revision hid it only because the move had not ended
        const current = copy.revision === content['revision'] && isDeepStrictEqual(value, HIDDEN);
        return (current ? inFile.get(JSON.stringify(at)) : undefined) ?? value;
      }
      plain = true;
      return typeof value === 'string' ? refFor(key, at, value) : HIDDEN;
    });
    const changed = !isDeepStrictEqual(next, copy.content);
    moved.push({ revision: copy.revision, content: next, changed, plain });
  }

  const newest = { newest: moved.at(-1)?.content };
  /** The file or the secrets are not written, so no copy is. */
  const stopped = (
    kind: 'secrets-unreadable' | 'write-failed',
    error?: unknown,
  ): MoveSensitive => ({
    ok: false,
    kind,
    content: input.content,
    // no ref is in the file yet
    follow: (running) => Promise.resolve(running),
    unmoved: [...unreadable, ...moved.filter(({ plain }) => plain).map((copy) => copy.revision)],
    ...(fileChanged ? {} : { compare: newest }),
    error,
  });

  try {
    if (Object.keys(added).length > 0) {
      if (!stored.ok) return stopped('secrets-unreadable');
      const secrets: Secrets = { ...stored.secrets, ...added };
      await replaceFile(path, stringify(secrets), SECRETS_MODE);
    }
    if (fileChanged) await replaceDynamicFile(stateDir, nextContent);
  } catch (error) {
    return stopped('write-failed', error);
  }
  const now = fileChanged ? deepFreeze(nextContent) : input.content;

  const follow: FollowMove = async (running) => {
    if (running === undefined || !isMapping(running)) return running;
    return map(running, () => (value, at) => {
      const ref = typeof value === 'string' ? known.get(memberValue(at, value)) : undefined;
      return ref === undefined ? value : { $secret: ref };
    });
  };

  // each on its own: one that cannot be written does not hold back the others
  const unmoved = [...unreadable];
  let failure: { readonly error: unknown } | undefined;
  for (const { revision, content: next, changed, plain } of moved) {
    if (!changed) continue;
    try {
      await replaceCopy(stateDir, revision, next);
    } catch (error) {
      failure ??= { error };
      if (plain) unmoved.push(revision);
    }
  }
  if (failure === undefined && unreadable.length === 0) return { ok: true, content: now, follow };
  return {
    ok: false,
    kind: failure === undefined ? 'copy-unreadable' : 'write-failed',
    content: now,
    follow,
    unmoved,
    compare: newest,
    ...failure,
  };
}

/** The kept copies, oldest first. One that does not parse has nothing to move. */
async function readCopies(
  stateDir: string,
): Promise<{ readonly copies: readonly Copy[]; readonly unreadable: readonly number[] }> {
  const copies: Copy[] = [];
  const unreadable: number[] = [];
  for (const revision of await listRevisions(stateDir)) {
    try {
      const copy = await readStored(revisionPath(stateDir, revision));
      if (copy.state === 'read' && isMapping(copy.content)) {
        copies.push({ revision, content: copy.content });
      }
    } catch {
      unreadable.push(revision);
    }
  }
  return { copies, unreadable };
}
