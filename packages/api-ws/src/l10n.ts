import { reservedTails, type DriverId, type LanguageTag, type Value } from '@kapsle/module-sdk';
import type { ExtensionContext, Session, WsExtension } from '@kapsle/ws-kit';

import { endpointSchemas } from './endpoint-schemas.js';
import { IntrospectionCache } from './introspection-cache.js';
import type { L10nConfig } from './l10n-config.js';
import type { L10nState } from './l10n-state.js';
import { acceptedLanguages, EVERY_LANGUAGE, requestedLanguages } from './language-list.js';
import { isMembers, mapMembers } from './members.js';
import { resolveIntrospection } from './resolve-introspection.js';
import { localize } from './resolve-schema.js';
import { resolveValue } from './resolve-value.js';

type Request = Parameters<NonNullable<WsExtension['beforeRequest']>>[0]['msg'];

/** The driver and the tail of an address; an api address has neither (33 §4). */
function split(
  address: string,
  drivers: ReadonlyMap<DriverId, unknown>,
): { readonly driver: DriverId; readonly tail: string } | undefined {
  const colon = address.indexOf(':');
  const name = address.slice(0, colon);
  const driver = [...drivers.keys()].find((id) => id === name);
  return colon < 0 || driver === undefined ? undefined : { driver, tail: address.slice(colon + 1) };
}

/** The generation of a full answer; `undefined` for a change. */
function generationOf(payload: Value) {
  if (!isMembers(payload) || payload['form'] !== 'full') return undefined;
  const { generation } = payload;
  if (!isMembers(generation)) return undefined;
  const { epoch, n } = generation;
  return typeof epoch === 'string' && typeof n === 'number' ? { epoch, n } : undefined;
}

/** The `lang` of a session, which `onConnection` set. */
function languagesOf({ state }: Session): readonly LanguageTag[] {
  const kept = state['l10n'];
  const lang = typeof kept === 'object' && kept !== null && 'lang' in kept ? kept.lang : undefined;
  return Array.isArray(lang) ? lang.filter((tag) => typeof tag === 'string') : EVERY_LANGUAGE;
}

const isEvery = (langs: readonly LanguageTag[]): boolean => langs[0] === '*';

/** The `l10n` extension: each session gets every `LocalizedText` in its language (32). */
export function createL10n(ctx: ExtensionContext, config: L10nConfig): WsExtension {
  const cache = new IntrospectionCache(config.cacheEntries);
  const schemas = endpointSchemas();
  ctx.onIntrospection((driver, introspection) => {
    cache.keepOnly(driver, introspection?.generation);
  });
  const fallback = requestedLanguages(config.defaultLang) ?? ['en'];

  /** Keeps `lang` for the session and tells the client. */
  const speak = (session: Session, lang: readonly LanguageTag[]): void => {
    const state: L10nState = { lang };
    session.state['l10n'] = state;
    session.send({ type: 'lang', lang });
  };

  /** The value of an endpoint of a driver; as it is when its schema is not known. */
  const atAddress = (address: string, value: Value, langs: readonly LanguageTag[]): Value => {
    const drivers = ctx.introspection();
    const target = split(address, drivers);
    const introspection = target === undefined ? undefined : drivers.get(target.driver);
    if (target === undefined || introspection === undefined) return value;
    const schema = schemas.at(introspection, target.tail);
    return schema === undefined ? value : resolveValue(schema, value, langs);
  };

  /** A `returnFields` answer: one member per field of the device (09 §3.7). */
  const fieldsAt = (address: string, body: Value, langs: readonly LanguageTag[]): Value => {
    const drivers = ctx.introspection();
    const target = split(address, drivers);
    const introspection = target === undefined ? undefined : drivers.get(target.driver);
    if (target === undefined || introspection === undefined || !isMembers(body)) return body;
    return mapMembers(body, (value, key) => {
      const schema = schemas.of(introspection, target.tail, key);
      return schema === undefined ? value : resolveValue(schema, value, langs);
    });
  };

  const choices = (body: Value, langs: readonly LanguageTag[]): Value =>
    Array.isArray(body)
      ? body.map((choice: Value) =>
          isMembers(choice)
            ? mapMembers(choice, (value, key) => (key === 'label' ? localize(value, langs) : value))
            : choice,
        )
      : body;

  const answer = (msg: Request, body: Value, langs: readonly LanguageTag[]): Value => {
    const tail = msg.address.slice(msg.address.indexOf(':') + 1);
    // `afterIntrospect` has seen it
    if (tail === reservedTails.introspect) return body;
    if (tail === reservedTails.refs) return choices(body, langs);
    if (msg.method === 'SUBSCRIBE' || msg.method === 'UNSUBSCRIBE') return body;
    return msg.method !== 'CALL' && msg.options?.['returnFields'] !== undefined
      ? fieldsAt(msg.address, body, langs)
      : atAddress(msg.address, body, langs);
  };

  return {
    messageTypes: ['lang', 'setLang'],
    onConnection(session) {
      speak(
        session,
        requestedLanguages(session.hello['lang']) ??
          acceptedLanguages(session.upgrade.headers['accept-language']) ??
          fallback,
      );
      return Promise.resolve();
    },
    onMessage(session, msg) {
      // `lang` is what the api sends; a list that names no language changes nothing
      if (msg.type !== 'setLang') return;
      speak(session, requestedLanguages(msg['lang']) ?? languagesOf(session));
    },
    afterRequest(response) {
      const { session, msg, res } = response;
      const langs = languagesOf(session);
      if (!res.ok || isEvery(langs)) return;
      response.res = { ...res, body: answer(msg, res.body, langs) };
    },
    afterIntrospect(introspect) {
      const { session, driver, payload } = introspect;
      const langs = languagesOf(session);
      if (isEvery(langs)) return;
      const resolve = () => resolveIntrospection(payload, langs);
      const generation = generationOf(payload);
      introspect.payload =
        generation === undefined ? resolve() : cache.get(driver, generation, langs, resolve);
    },
    onPush(session, push) {
      const langs = languagesOf(session);
      if (isEvery(langs) || !('value' in push)) return push;
      const tail = push.address.slice(push.address.indexOf(':') + 1);
      // not from the cache: a pushed table went through the hooks, `acl` may have cut it
      const value =
        tail === reservedTails.introspect
          ? resolveIntrospection(push.value, langs)
          : atAddress(push.address, push.value, langs);
      return { ...push, value };
    },
  };
}
