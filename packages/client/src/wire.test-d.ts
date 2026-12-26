import { describe, expectTypeOf, it } from 'vitest';

import type {
  ApiAddress,
  ClientHello,
  Control,
  ErrorKind,
  Limits,
  Method,
  ResponseError,
  ServerHello,
  Value,
  WireError,
  WireEvent,
  WireProof,
  WireRequest,
  WireResponse,
} from './index.js';

describe('wire: types', () => {
  it('[33 §2] ClientHello is a hello of v 1; client is optional', () => {
    expectTypeOf<ClientHello['type']>().toEqualTypeOf<'hello'>();
    expectTypeOf<ClientHello['v']>().toEqualTypeOf<1>();
    expectTypeOf<ClientHello['client']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<{ type: 'hello'; v: 1 }>().toExtend<ClientHello>();
    expectTypeOf<{ type: 'hello'; v: 1; client: string }>().toExtend<ClientHello>();
    expectTypeOf<{ type: 'hello'; v: 2 }>().not.toExtend<ClientHello>();
    expectTypeOf<{ type: 'hello' }>().not.toExtend<ClientHello>();
    expectTypeOf<{ v: 1 }>().not.toExtend<ClientHello>();
  });

  it('[33 §2] ClientHello takes the keys of extensions, if they are a Value', () => {
    const hello: ClientHello = { type: 'hello', v: 1, lang: 'cs' };
    expectTypeOf(hello['lang']).toEqualTypeOf<Value | undefined>();

    // @ts-expect-error -- a function is not a Value
    const bad: ClientHello = { type: 'hello', v: 1, lang: () => 'cs' };
    expectTypeOf(bad).toEqualTypeOf<ClientHello>();
  });

  it('[33 §2] every field of ServerHello is required; ids are plain strings', () => {
    expectTypeOf<ServerHello>().toEqualTypeOf<{
      readonly type: 'hello';
      readonly v: 1;
      readonly apiId: string;
      readonly kapsleVersion: string;
      readonly session: string;
      readonly limits: Limits;
    }>();
  });

  it('[33 §2] every field of Limits is a required number', () => {
    expectTypeOf<Limits>().toEqualTypeOf<{
      readonly maxMessageBytes: number;
      readonly maxSubscriptions: number;
      readonly defaultTimeoutMs: number;
      readonly maxTimeoutMs: number;
    }>();
  });

  it("[33 §3] an ApiAddress starts with '$'", () => {
    expectTypeOf<ApiAddress>().toEqualTypeOf<`$${string}`>();
    expectTypeOf<'$links'>().toExtend<ApiAddress>();
    expectTypeOf<'ONB:2.unipi.di.01'>().not.toExtend<ApiAddress>();
    expectTypeOf<string>().not.toExtend<ApiAddress>();
  });

  it('[33 §3] WireRequest needs id, address and method; the address is a plain string', () => {
    expectTypeOf<WireRequest>().toEqualTypeOf<{
      readonly id: string;
      readonly address: string;
      readonly method: Method;
      readonly payload?: Value;
      readonly options?: Readonly<Record<string, Value>>;
      readonly timeoutMs?: number;
      readonly proof?: WireProof;
    }>();
  });

  it('[33 §3] WireProof has a nonce and one of four kinds', () => {
    expectTypeOf<WireProof>().toEqualTypeOf<{
      readonly nonce: string;
      readonly kind: 'uv' | 'pin' | 'ack' | 'password';
      readonly keyId?: string;
      readonly sig?: string;
      readonly pin?: string;
      readonly password?: string;
    }>();
  });

  it('[33 §3] WireResponse narrows on ok: a body or an error', () => {
    expectTypeOf<Extract<WireResponse, { ok: true }>>().toEqualTypeOf<{
      readonly re: string;
      readonly ok: true;
      readonly body: Value;
    }>();
    expectTypeOf<Extract<WireResponse, { ok: false }>>().toEqualTypeOf<{
      readonly re: string;
      readonly ok: false;
      readonly error: WireError;
    }>();
    expectTypeOf<WireResponse['ok']>().toEqualTypeOf<boolean>();
  });

  it('[33 §3] WireEvent needs only the address; seq is a plain number', () => {
    expectTypeOf<WireEvent>().toEqualTypeOf<{
      readonly address: string;
      readonly seq?: number;
      readonly value?: Value;
      readonly error?: WireError;
    }>();
  });

  it('[33 §3] Control has a string type; its other keys are a Value', () => {
    expectTypeOf<Control['type']>().toEqualTypeOf<string>();
    expectTypeOf<Control['token']>().toEqualTypeOf<Value>();
    expectTypeOf<{ type: 'auth'; token: string }>().toExtend<Control>();
    expectTypeOf<{ token: string }>().not.toExtend<Control>();
    expectTypeOf<{ type: number }>().not.toExtend<Control>();
    expectTypeOf<{ type: 'auth'; token: () => string }>().not.toExtend<Control>();
  });

  it("[33 §3] WireError is a ResponseError, an internal-error with ref, or an api's refusal", () => {
    expectTypeOf<ResponseError>().toExtend<WireError>();
    expectTypeOf<{ kind: 'internal-error'; ref: string }>().toExtend<WireError>();
    expectTypeOf<{ kind: 'ws'; code: 'duplicate-id' }>().toExtend<WireError>();
    expectTypeOf<{ kind: 'auth'; code: string; detail: string }>().toExtend<WireError>();
    expectTypeOf<{ kind: 'ws' }>().not.toExtend<WireError>();
    expectTypeOf<{ kind: 'internal-error' }>().not.toExtend<WireError>();
    expectTypeOf<{ code: string }>().not.toExtend<WireError>();
  });

  it('[05 §2] Method is exactly the five methods', () => {
    expectTypeOf<Method>().toEqualTypeOf<'GET' | 'SET' | 'CALL' | 'SUBSCRIBE' | 'UNSUBSCRIBE'>();
  });

  it('[05 §8] ErrorKind is the closed set', () => {
    expectTypeOf<ErrorKind>().toEqualTypeOf<
      | 'unknown-address'
      | 'unsupported-method'
      | 'bad-payload'
      | 'not-subscribed'
      | 'not-ready'
      | 'unreachable'
      | 'timeout'
      | 'deadline-exceeded'
      | 'link-down'
      | 'internal-error'
      | 'domain-error'
    >();
  });

  it('[05 §8] only a domain-error needs domainErrorKind', () => {
    expectTypeOf<ResponseError['kind']>().toEqualTypeOf<ErrorKind>();
    expectTypeOf<{ kind: 'timeout'; detail: string }>().toExtend<ResponseError>();
    expectTypeOf<{ kind: 'domain-error'; detail: string }>().not.toExtend<ResponseError>();
    expectTypeOf<{
      kind: 'domain-error';
      domainErrorKind: string;
      detail: string;
    }>().toExtend<ResponseError>();
  });
});
