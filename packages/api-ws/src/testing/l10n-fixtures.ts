/**
 * The `l10n` extension without a socket (32 §7): a fixture driver whose schemas and values carry
 * `LocalizedText`, an `ExtensionContext` that knows its introspection, and sessions that keep what
 * they are sent.
 */
import { FixtureDriver, fixtureTypes, type FixtureDevice } from '@kapsle/driver-kit/testing';
import {
  address,
  apiId,
  createKit,
  driverId,
  isDriverKitIntrospection,
  kvClient,
  tail,
  type ChannelType,
  type DeviceType,
  type DriverId,
  type DriverKitIntrospection,
  type GroupId,
  type LocalizedText,
  type MethodType,
  type ReadingType,
  type Request,
  type Value,
  type ValueSchema,
} from '@kapsle/module-sdk';
import { fakeContext, FakeLogger, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import type { ExtensionContext, Session, WsExtension } from '@kapsle/ws-kit';

const { device, reading, channel, method, Values } = createKit('device');

/** The wire types, as `ws-kit` hands them to an extension. */
export type Control = Parameters<NonNullable<WsExtension['onMessage']>>[1];
export type WireEvent = Parameters<NonNullable<WsExtension['onPush']>>[1];
export type WireRequest = Parameters<NonNullable<WsExtension['beforeRequest']>>[0]['msg'];
export type WireResponse = Parameters<NonNullable<WsExtension['afterRequest']>>[0]['res'];

/** The driver of the fixtures. */
export const D1: DriverId = driverId('d1');

/** A text of the languages `en` and `cs`, which tell each other apart. */
export function both(en: string): Readonly<Record<'en' | 'cs', string>> {
  return { en, cs: `${en} (cs)` };
}

const isMembers = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isValue = (value: unknown): value is Value => value !== undefined;

/** The members of an object; throws for anything else. */
export function members(value: unknown): Readonly<Record<string, unknown>> {
  if (!isMembers(value)) throw new Error('not an object');
  return value;
}

/** `value` as it crosses the wire. */
export function wire(value: unknown): Value {
  const copy: unknown = JSON.parse(JSON.stringify(value));
  if (!isValue(copy)) throw new Error('not a value');
  return copy;
}

/** A channel with annotations in its `schema`. */
export const mode: DeviceType<{ readonly '@': ChannelType<string> }> = device('l10n.mode', {
  '@': channel(
    Values.string({
      label: both('Mode'),
      hint: both('Mode hint'),
      helpMd: both('Mode help'),
      enumValues: ['auto', 'off'],
      enumLabels: { auto: both('Auto'), off: both('Off') },
    }),
    { subscribe: true },
  ),
});

/** A channel with a `set` type and a method with arguments, so `setSchema` and `argsSchema` exist. */
export const lamp: DeviceType<{
  readonly '@': ChannelType<{ readonly on: boolean }, { readonly command: string }>;
  readonly blink: MethodType<{ readonly message: LocalizedText }, { readonly why: string }>;
}> = device('l10n.lamp', {
  '@': channel(Values.struct({ on: Values.bool({ label: both('State') }) }), {
    set: Values.struct({ command: Values.string({ label: both('Command') }) }),
    subscribe: true,
  }),
  blink: method(
    'mutates',
    Values.struct({ message: Values.text({ label: both('Message') }) }),
    Values.struct({ why: Values.string({ label: both('Why') }) }),
  ),
});

/** `text` nested in every composed type, beside members that only look like it. */
export const box: DeviceType<{ readonly '@': ReadingType<unknown> }> = device('l10n.box', {
  '@': reading(
    Values.struct({
      title: Values.text(),
      // a member named like an annotation is a schema, not a text
      label: Values.string({ label: both('Label member') }),
      plain: Values.string(),
      tags: Values.record(Values.string()),
      data: Values.json(),
      items: Values.array(Values.struct({ title: Values.text() })),
      byKey: Values.record(Values.text()),
      either: Values.union('kind', {
        shown: Values.struct({ name: Values.text() }),
        raw: Values.struct({ name: Values.json() }),
      }),
    }),
    { subscribe: true },
  ),
});

/** A `schema` value: a form with its own annotations. */
export const form: DeviceType<{ readonly '@': ReadingType<ValueSchema> }> = device('l10n.form', {
  '@': reading(Values.schema(), { subscribe: true }),
});

/** Fields and no `'@'`, for `returnFields` (09 §3.7). */
export const panel: DeviceType<{
  readonly heading: ChannelType<LocalizedText>;
  readonly note: ReadingType<LocalizedText>;
  readonly raw: ReadingType<Readonly<Record<string, string>>>;
}> = device('l10n.panel', {
  heading: channel(Values.text(), { subscribe: true }),
  note: reading(Values.text()),
  raw: reading(Values.record(Values.string())),
});

/** The value of the `form` device. */
export const FORM: Value = {
  type: 'struct',
  label: both('Form'),
  fields: {
    level: {
      type: 'primitive',
      format: 'string',
      label: both('Level'),
      hint: both('Level hint'),
      helpMd: both('Level help'),
      enumValues: ['low'],
      enumLabels: { low: both('Low') },
    },
  },
};

export interface TextDriver {
  readonly mode: FixtureDevice<(typeof mode)['fields']>;
  readonly lamp: FixtureDevice<(typeof lamp)['fields']>;
  readonly title: FixtureDevice<(typeof fixtureTypes.text)['fields']>;
  /** The answer of the driver to a request on `<tail>`, as the api relays it. */
  ask(method: Request['method'], at: string, extra?: Extra): Promise<Value>;
  /** Binds another `mode` device under `at` in the group `late`, which it defines. */
  grow(at: string): void;
}

type Extra = Pick<Request, 'payload' | 'options'>;

const isGroupId = (id: string): id is GroupId => id !== '';

function group(id: string): GroupId {
  if (!isGroupId(id)) throw new Error('an empty group id');
  return id;
}

/** The fixture driver `d1`, attached. */
export function textDriver(): TextDriver {
  const ctx = fakeContext({ id: D1 });
  const driver = new FixtureDriver(ctx);
  driver.kit.defineGroup(group('lights'), { label: both('Lights') });
  const made = {
    mode: driver.bind(tail('mode'), mode, { '@': 'auto' }, { group: group('lights') }),
    lamp: driver.bind(tail('lamp'), lamp, { '@': { on: false } }, { label: 'Hall lamp' }),
    title: driver.bind(tail('title'), fixtureTypes.text, { '@': both('Kitchen') }),
  };
  driver.bind(tail('box'), box, {
    '@': {
      title: both('Box'),
      label: 'typed',
      plain: 'plain',
      tags: { en: 'tag en', cs: 'tag cs' },
      data: { en: 'data en', cs: 'data cs' },
      items: [{ title: both('Item') }, { title: 'only English' }],
      byKey: { first: both('First') },
      either: { kind: 'shown', name: both('Shown') },
    },
  });
  driver.bind(tail('form'), form, { '@': FORM });
  driver.bind(tail('panel'), panel, {
    heading: both('Panel'),
    note: both('Note'),
    raw: { en: 'raw en', cs: 'raw cs' },
  });
  driver.kit.registerRefType('room', {
    list: () =>
      Promise.resolve([
        { id: 'r1', label: both('Kitchen'), path: 'Ground' },
        { id: 'r2', label: 'Hall' },
      ]),
  });
  driver.attach();
  return {
    ...made,
    ask: async (verb, at, extra = {}) => {
      const res = await ctx.messaging.request({
        address: address(D1, tail(at)),
        method: verb,
        ...extra,
      });
      if (!res.ok) throw new Error(`${verb} ${at} answered ${res.error.kind}`);
      return res.body;
    },
    grow: (at) => {
      driver.kit.defineGroup(group('late'), { label: both('Late') });
      driver.bind(tail(at), mode, { '@': 'off' }, { group: group('late') });
    },
  };
}

export interface Context {
  readonly ctx: ExtensionContext;
  /** Reads the driver's introspection again and tells the extension, as `ws-kit` does. */
  load(driver: TextDriver): Promise<DriverKitIntrospection>;
}

/** The context of the api `ws`; it knows what `load` read. */
export function context(): Context {
  const known = new Map<DriverId, DriverKitIntrospection>();
  const listeners: ((driver: DriverId, introspection: DriverKitIntrospection) => void)[] = [];
  const unused = (): never => {
    throw new Error('not part of this fake');
  };
  const ctx: ExtensionContext = {
    api: { id: apiId('ws'), publicUrl: 'http://127.0.0.1:8401', extensions: ['l10n'] },
    plugins: new FakePluginRegistry(),
    log: new FakeLogger(),
    kv: kvClient(fakeContext().messaging),
    introspection: () => new Map(known),
    onIntrospection: (cb) => {
      listeners.push(cb);
    },
    onLink: () => undefined,
    subscribe: (at) => ({ address: at }),
    unsubscribe: () => undefined,
    publish: () => undefined,
    private: unused,
    get: unused,
    set: unused,
    call: unused,
  };
  return {
    ctx,
    load: async (driver) => {
      const body = await driver.ask('GET', '$introspect');
      if (!isDriverKitIntrospection(body)) throw new Error('not a full introspection');
      known.set(D1, body);
      for (const cb of listeners) cb(D1, body);
      return body;
    },
  };
}

/** One session, with the control messages it was sent. */
export interface FakeSession extends Session {
  readonly sent: readonly Control[];
}

export interface Opening {
  /** `hello.lang`, absent when `undefined`. */
  readonly lang?: Value | undefined;
  readonly acceptLanguage?: string;
}

let sessions = 0;

/** A session on which `onConnection` of `extension` ran. */
export async function open(extension: WsExtension, opening: Opening = {}): Promise<FakeSession> {
  const { lang, acceptLanguage } = opening;
  const sent: Control[] = [];
  sessions += 1;
  const session: FakeSession = {
    id: `s${String(sessions)}`,
    hello: { type: 'hello', v: 1, ...(lang === undefined ? {} : { lang }) },
    upgrade: {
      ip: '127.0.0.1',
      headers: acceptLanguage === undefined ? {} : { 'accept-language': acceptLanguage },
    },
    state: {},
    sent,
    send: (msg) => {
      sent.push(msg);
    },
    receive: () => Promise.reject(new Error('no message')),
    close: () => undefined,
  };
  await extension.onConnection?.(session);
  return session;
}

/** An `$introspect` answer of `d1` as `session` gets it: the payload after the two hooks. */
export function introspected(extension: WsExtension, session: Session, payload: Value): Value {
  const ctx = { session, driver: D1, payload };
  extension.beforeIntrospect?.(ctx);
  extension.afterIntrospect?.(ctx);
  return ctx.payload;
}

/** A response as `session` gets it, after the two hooks. */
export async function responded(
  extension: WsExtension,
  session: Session,
  request: Omit<WireRequest, 'id'>,
  response:
    { readonly body: Value } | { readonly error: Extract<WireResponse, { ok: false }>['error'] },
): Promise<WireResponse> {
  const msg: WireRequest = { id: 'q1', ...request };
  await extension.beforeRequest?.({ session, sent: msg, msg, refuse: () => undefined });
  const res: WireResponse =
    'body' in response
      ? { re: 'q1', ok: true, body: response.body }
      : { re: 'q1', ok: false, error: response.error };
  const ctx = { session, msg, res };
  extension.afterRequest?.(ctx);
  return ctx.res;
}

/** The body `session` gets of an ok response to `method` on `d1:<at>`. */
export async function answered(
  extension: WsExtension,
  session: Session,
  request: { readonly method: WireRequest['method']; readonly at: string } & Extra,
  body: Value,
): Promise<Value> {
  const { at, ...rest } = request;
  const res = await responded(extension, session, { ...rest, address: `d1:${at}` }, { body });
  if (!res.ok) throw new Error('the response became an error');
  return res.body;
}

/** An event of `d1:<at>` as `session` gets it. */
export function pushed(
  extension: WsExtension,
  session: Session,
  at: string,
  value: Value,
): WireEvent | null | undefined {
  return extension.onPush?.(session, { address: `d1:${at}`, seq: 1, value });
}
