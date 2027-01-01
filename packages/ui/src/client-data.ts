import type { Value } from '@kapsle/module-sdk';
import type { ApiRequestCtx, ExtensionContext, Session, WsExtension } from '@kapsle/ws-kit';
import { z } from 'zod';

import { clientDataAddresses } from './client-data-addresses.js';
import type { InspectorError } from './inspector-error.js';
import type { ListedApp } from './plugin-list.js';
import { createSharedApps } from './shared-apps.js';

/** What the client data needs of the extension. */
export interface ClientDataDeps {
  readonly kv: ExtensionContext['kv'];
  readonly publish: ExtensionContext['publish'];
  /** The apps in `plugins` of `plugins.json`, by id. They are known after `configure`. */
  readonly apps: () => ReadonlyMap<string, ListedApp>;
}

const USER = '$ext.inspector.user';
const SHARED = '$ext.inspector.shared';
/** The shared key that holds the app instances (34-02-03 §10.1). */
const APPS = 'apps';

// The limits of 34 §5.
const KEY = /^[A-Za-z0-9._-]{1,128}$/;
const MAX_VALUE_BYTES = 64 * 1024;
const MAX_USER_KEYS = 64;
const MAX_USER_BYTES = 256 * 1024;

/** Whose data a request is for. */
interface Owner {
  readonly root: typeof USER | typeof SHARED;
  /** Of the stored keys. */
  readonly prefix: string;
  /** Absent: the data is shared. */
  readonly principal?: string;
}

const authState = z.object({ principal: z.string() });

/** The principal `auth` left (30 §9.1); `undefined` when there is none. */
const principalOf = ({ state }: Session): string | undefined =>
  authState.safeParse(state['auth']).data?.principal;

const sizeOf = (value: Value): number => Buffer.byteLength(JSON.stringify(value));

function refuse(ctx: ApiRequestCtx, code: InspectorError['code'], detail?: string): never {
  const error: InspectorError = {
    kind: 'inspector',
    code,
    ...(detail === undefined ? {} : { detail }),
  };
  return ctx.refuse(error);
}

function ownerOf(ctx: ApiRequestCtx): Owner {
  const { session, msg } = ctx;
  if (msg.address !== USER && !msg.address.startsWith(`${USER}.`)) {
    return { root: SHARED, prefix: 'shared.' };
  }
  if (session.state['auth'] === undefined) return refuse(ctx, 'no-user');
  const principal = principalOf(session);
  // not `no-user`, which only ever means that there is no auth extension
  if (principal === undefined) throw new Error('`session.state.auth` has no string `principal`');
  return { root: USER, prefix: `user.${principal}/`, principal };
}

/** The data of each user and the shared data of the Inspector, kept in `kv` (34 §5). */
export function createClientData({
  kv,
  publish,
  apps,
}: ClientDataDeps): Required<Pick<WsExtension, 'apiAddresses' | 'onApiRequest'>> {
  const sharedApps = createSharedApps(apps);
  const isApps = ({ root }: Owner, key: string): boolean => root === SHARED && key === APPS;

  const keysOf = async ({ prefix }: Owner): Promise<readonly string[]> =>
    (await kv.list())
      .filter((stored) => stored.startsWith(prefix))
      .map((stored) => stored.slice(prefix.length))
      // a `/` in the rest: the principal is a longer one
      .filter((key) => KEY.test(key));

  const read = async (owner: Owner, key: string): Promise<Value> => {
    // nothing is stored under such a key, and it could lead to the data of another principal
    if (!KEY.test(key)) return null;
    const value = (await kv.get(owner.prefix + key)) ?? null;
    return isApps(owner, key) ? sharedApps.withIssues(value) : value;
  };

  /** Whether the user stays within the totals with `bytes` under `key`. */
  const fits = async (owner: Owner, key: string, bytes: number): Promise<boolean> => {
    const others = (await keysOf(owner)).filter((other) => other !== key);
    if (others.length >= MAX_USER_KEYS) return false;
    const values = await Promise.all(others.map((other) => kv.get(owner.prefix + other)));
    const used = values.reduce<number>(
      (sum, value) => sum + (value === undefined ? 0 : sizeOf(value)),
      0,
    );
    return used + bytes <= MAX_USER_BYTES;
  };

  const write = async (
    ctx: ApiRequestCtx,
    owner: Owner,
    key: string,
    sent: Value,
  ): Promise<Value> => {
    if (!KEY.test(key)) return refuse(ctx, 'limit-exceeded', 'the key');
    const stored = owner.prefix + key;
    const value = isApps(owner, key) ? sharedApps.withoutIssues(sent) : sent;
    if (value === null) {
      await kv.delete(stored);
    } else {
      const bytes = sizeOf(value);
      if (bytes > MAX_VALUE_BYTES) return refuse(ctx, 'limit-exceeded', 'the value');
      if (owner.principal !== undefined && !(await fits(owner, key, bytes))) {
        return refuse(ctx, 'limit-exceeded', 'the data of the user');
      }
      if (isApps(owner, key)) {
        const reason = sharedApps.refusal(value, await kv.get(stored));
        if (reason !== undefined) return refuse(ctx, 'invalid-instance', reason);
      }
      await kv.set(stored, value);
    }
    const shown = isApps(owner, key) ? sharedApps.withIssues(value) : value;
    const { principal } = owner;
    publish(
      `${owner.root}.${key}`,
      shown,
      principal === undefined ? undefined : (session) => principalOf(session) === principal,
    );
    return shown;
  };

  // One SET at a time: each checks what is stored before it writes.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = (change: () => Promise<Value>): Promise<Value> => {
    const next = last.then(change);
    // the sender of the failed one gets its error; the next one runs all the same
    last = next.catch(() => undefined);
    return next;
  };

  return {
    apiAddresses: clientDataAddresses,
    async onApiRequest(ctx) {
      const { address, method, payload } = ctx.msg;
      const owner = ownerOf(ctx);
      if (address === owner.root) return keysOf(owner);
      const key = address.slice(owner.root.length + 1);
      if (method !== 'SET') return read(owner, key);
      if (payload === undefined) {
        const detail = 'a SET needs a payload';
        return ctx.refuse({ kind: 'bad-payload', code: 'no-payload', detail });
      }
      return inTurn(() => write(ctx, owner, key, payload));
    },
  };
}
