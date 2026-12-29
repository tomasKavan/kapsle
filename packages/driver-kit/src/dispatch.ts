import type { Value } from '@kapsle/client';
import {
  messageId,
  reservedTails,
  tail as toTail,
  Values,
  type Codec,
  type InstanceContext,
  type Request,
  type Response,
  type ResponseError,
  type Tail,
} from '@kapsle/module-sdk';

import type { DeviceTable, Field } from './device-table.js';
import { DomainRefusal } from './domain-refusal.js';
import { getReturnFields } from './get-return-fields.js';
import type { Health } from './health.js';
import type { Introspection } from './introspect.js';
import { isMembers, type RefTypes } from './ref-types.js';
import { RejectedPayload } from './rejected-payload.js';
import type { ReturnFields } from './return-fields.js';
import { SourceTimeout } from './source-timeout.js';
import { SourceUnreachable } from './source-unreachable.js';

type Outcome =
  | { readonly ok: true; readonly body: Value }
  | { readonly ok: false; readonly error: ResponseError };

/** A field to be answered with `'@'`, under its key. */
type Named = readonly [key: string, field: Field];

const failed = (kind: Exclude<ResponseError['kind'], 'domain-error'>, detail: string): Outcome => ({
  ok: false,
  error: { kind, detail },
});

const done = (body: Value): Outcome => ({ ok: true, body });

/** What `CALL $refs` takes (09 §3.13). */
const refsArgs = Values.struct({
  type: Values.string(),
  filter: Values.optional(Values.json()),
});

/** The answer to one request against the bound devices (09 §3.6, §3.7). Never rejects. */
export async function dispatch(
  ctx: InstanceContext,
  table: DeviceTable,
  refs: RefTypes,
  introspection: Introspection,
  health: Health,
  req: Request,
): Promise<Response> {
  let outcome: Outcome;
  try {
    outcome = await route(ctx, table, refs, introspection, health, req);
  } catch (error) {
    outcome = thrown(ctx, req, error);
  }
  return { v: 1, id: messageId(`re:${req.id}`), re: req.id, ...outcome };
}

/** What a thrown handler answers; only `GET` and `SET` may report a source that is down. */
function thrown(ctx: InstanceContext, req: Request, error: unknown): Outcome {
  if (error instanceof RejectedPayload) return failed('bad-payload', error.detail);
  if (error instanceof SourceUnreachable && req.method !== 'CALL') {
    return failed('unreachable', error.detail);
  }
  ctx.log.error('a request handler threw', error, { tail: req.address, method: req.method });
  return failed('internal-error', 'the handler failed');
}

async function route(
  ctx: InstanceContext,
  table: DeviceTable,
  refs: RefTypes,
  introspection: Introspection,
  health: Health,
  req: Request,
): Promise<Outcome> {
  // A handler's `address` is the bare tail (05 §4).
  const at = toTail(req.address);
  // Refused before any handler runs, so that a refused request changes nothing (09 §3.10).
  const introspects = req.method === 'GET' && at === reservedTails.introspect;
  if (req.options?.['since'] !== undefined && !introspects) {
    return failed('bad-payload', `since is valid only on GET ${reservedTails.introspect}`);
  }
  if (req.method !== 'GET' && req.method !== 'SET') {
    if (req.options?.['returnFields'] !== undefined) {
      return failed('bad-payload', `returnFields is not valid on ${req.method}`);
    }
  }
  const returnFields = getReturnFields(req);
  const field = table.field(at);

  switch (req.method) {
    case 'GET': {
      if (returnFields !== undefined) return getFields(ctx, table, at, returnFields, req);
      if (at === reservedTails.introspect) return done(introspection.answer(req));
      if (at === reservedTails.unreachable) return done(table.unreachable());
      if (at === reservedTails.health) return getHealth(health);
      if (field === undefined) return unknown(at);
      return get(ctx, table, field, req);
    }
    case 'SET':
      return set(ctx, table, at, returnFields, req);
    case 'CALL':
      if (at === reservedTails.refs) return listRefs(refs, req);
      if (field === undefined) return unknown(at);
      return call(ctx, field, req);
    // The messaging layer answers these itself (05 §4).
    case 'SUBSCRIBE':
    case 'UNSUBSCRIBE':
      return failed('unsupported-method', req.method);
  }
}

const unknown = (at: Tail): Outcome => failed('unknown-address', `nothing is bound at ${at}`);

/** `unknown-address` until the driver has said how it is (09 §3.16). */
function getHealth(health: Health): Outcome {
  const value = health.answer();
  return value === undefined ? unknown(reservedTails.health) : done(value);
}

const unsupported = (field: Field, req: Request): Outcome =>
  failed('unsupported-method', `${req.method} on a ${field.type.shape}`);

/** A field bound without the handler its request needs is a driver bug. */
function unwired(ctx: InstanceContext, field: Field, req: Request): Outcome {
  const detail = `no handler for ${req.method}`;
  ctx.log.error(detail, undefined, { tail: field.handle.tail });
  return failed('internal-error', detail);
}

async function get(
  ctx: InstanceContext,
  table: DeviceTable,
  field: Field,
  req: Request,
): Promise<Outcome> {
  const { type, slot } = field;
  if (type.shape === 'method') return unsupported(field, req);
  if (table.silenced(field)) return failed('unreachable', 'the device is unreachable');
  if (slot.onGet === undefined) return unwired(ctx, field, req);
  return done(type.codec.encode(await slot.onGet(req)));
}

/**
 * The fields `returnFields` asks of the device at `at`, `'@'` first; or why they cannot be given.
 */
function named(
  table: DeviceTable,
  at: Tail,
  returnFields: ReturnFields,
): readonly Named[] | Outcome {
  const bound = table.fieldsOf(at);
  if (bound === undefined) {
    return table.field(at) === undefined
      ? unknown(at)
      : failed('bad-payload', `returnFields on ${at}, which is no device`);
  }
  const gettable = (field: Field): boolean => field.type.shape !== 'method';
  if (returnFields === '*') return [...bound].filter(([, field]) => gettable(field));

  const root = bound.get('@');
  const keys = new Set(root === undefined ? returnFields : ['@', ...returnFields]);
  const found: Named[] = [];
  for (const key of keys) {
    const field = bound.get(key);
    if (field === undefined || !gettable(field)) {
      return failed('bad-payload', `returnFields: ${key} is no field that can be read`);
    }
    found.push([key, field]);
  }
  return found;
}

/** The record of `fields`; `written` is what `'@'` answers when it was just set. */
async function record(
  ctx: InstanceContext,
  table: DeviceTable,
  fields: readonly Named[],
  req: Request,
  written?: Value,
): Promise<Outcome> {
  const answers = await Promise.all(
    fields.map(async ([key, field]) => {
      const outcome =
        key === '@' && written !== undefined ? done(written) : await get(ctx, table, field, req);
      return [key, outcome] as const;
    }),
  );
  const body: [string, Value][] = [];
  for (const [key, outcome] of answers) {
    if (!outcome.ok) return outcome;
    body.push([key, outcome.body]);
  }
  return done(Object.fromEntries(body));
}

async function getFields(
  ctx: InstanceContext,
  table: DeviceTable,
  at: Tail,
  returnFields: ReturnFields,
  req: Request,
): Promise<Outcome> {
  const fields = named(table, at, returnFields);
  return 'ok' in fields ? fields : record(ctx, table, fields, req);
}

/** Writes `'@'` only; with `returnFields` its siblings are read back (09 §3.7). */
async function set(
  ctx: InstanceContext,
  table: DeviceTable,
  at: Tail,
  returnFields: ReturnFields | undefined,
  req: Request,
): Promise<Outcome> {
  const field = table.field(at);
  if (field === undefined) return unknown(at);
  // Checked before the write, so a refused request changes nothing.
  const fields = returnFields === undefined ? undefined : named(table, at, returnFields);
  if (fields !== undefined && 'ok' in fields) return fields;

  const { type, slot } = field;
  if (type.shape !== 'channel') return unsupported(field, req);
  if (slot.onSet === undefined) return unwired(ctx, field, req);
  const codec = type.setCodec ?? type.codec;
  if (!accepts(codec, req.payload)) return failed('bad-payload', 'the payload is refused');
  let echo: unknown;
  try {
    echo = await slot.onSet(codec.decode(req.payload), req);
  } catch (error) {
    if (error instanceof DomainRefusal && type.errorKinds?.includes(error.kind) === true) {
      const domainErrorKind = error.kind;
      return {
        ok: false,
        error: { kind: 'domain-error', domainErrorKind, detail: domainErrorKind },
      };
    }
    // Here and not in `thrown`: from an `onGet`, a sibling's too, it is a handler bug.
    if (error instanceof SourceTimeout) return failed('timeout', error.detail);
    throw error;
  }
  const written = codec.encode(echo);
  if (fields === undefined) return done(written);

  // `thrown` logs a handler bug; its answer is replaced below, as the write was sent (09 §3.7).
  const read = await record(ctx, table, fields, req, written).catch((error: unknown) =>
    thrown(ctx, req, error),
  );
  return read.ok ? read : failed('timeout', 'written, but a sibling could not be read');
}

async function listRefs(refs: RefTypes, req: Request): Promise<Outcome> {
  const { payload } = req;
  if (!accepts(refsArgs.codec, payload) || !isMembers(payload)) {
    return failed('bad-payload', 'the payload is refused');
  }
  const { type } = refsArgs.codec.decode(payload);
  const ref = refs.get(type);
  if (ref === undefined) return failed('bad-payload', `unknown ref type ${type}`);
  // The filter goes to `list` as it came: any wire value.
  const choices = await ref.list(payload['filter']);
  return done(
    choices.map(({ id, label, path }) => ({ id, label, ...(path === undefined ? {} : { path }) })),
  );
}

function accepts(codec: Codec<unknown>, payload: Value | undefined): payload is Value {
  return payload !== undefined && codec.validate(payload);
}

async function call(ctx: InstanceContext, field: Field, req: Request): Promise<Outcome> {
  const { type, slot } = field;
  if (type.shape !== 'method') return unsupported(field, req);
  if (slot.onCall === undefined) return unwired(ctx, field, req);
  const { argsCodec } = type;
  let args: unknown;
  if (argsCodec !== undefined) {
    if (!accepts(argsCodec, req.payload)) return failed('bad-payload', 'the payload is refused');
    args = argsCodec.decode(req.payload);
  } else if (req.payload !== undefined && req.payload !== null) {
    return failed('bad-payload', 'the method takes no payload');
  }

  const outcome = await slot.onCall(args, req);
  if (outcome.ok) return done(type.resultCodec.encode(outcome.result));
  const rest = { detail: outcome.detail, info: outcome.info };
  if (outcome.kind !== 'domain-error') return { ok: false, error: { kind: outcome.kind, ...rest } };

  const { domainErrorKind } = outcome;
  if (type.errorKinds?.includes(domainErrorKind) !== true) {
    ctx.log.error(`undeclared domain error ${domainErrorKind}`, undefined, { tail: req.address });
    return failed('internal-error', 'the handler failed');
  }
  return { ok: false, error: { kind: 'domain-error', domainErrorKind, ...rest } };
}
