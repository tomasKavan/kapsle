import type {
  ErrorKind as ClientErrorKind,
  Method as ClientMethod,
  ResponseError as ClientResponseError,
  Value as ClientValue,
} from '@kapsle/client';
import { describe, expectTypeOf, it } from 'vitest';

import type {
  Address,
  ApiId,
  CallHandle,
  DriverId,
  ErrorKind,
  IntrospectAnswer,
  IntrospectionBase,
  IntrospectionChangeBase,
  MessageId,
  Method,
  Response,
  ResponseError,
  Seq,
  Tail,
  Value,
} from './index.js';

describe('messaging: types', () => {
  it('[05 §2] the branded ids are not interchangeable with each other', () => {
    expectTypeOf<DriverId>().not.toExtend<ApiId>();
    expectTypeOf<ApiId>().not.toExtend<DriverId>();
    expectTypeOf<Tail>().not.toExtend<Address>();
    expectTypeOf<Address>().not.toExtend<Tail>();
    expectTypeOf<MessageId>().not.toExtend<DriverId>();
    expectTypeOf<DriverId>().not.toExtend<MessageId>();
  });

  it('[05 §2] a primitive is not a branded id', () => {
    expectTypeOf<string>().not.toExtend<DriverId>();
    expectTypeOf<string>().not.toExtend<ApiId>();
    expectTypeOf<string>().not.toExtend<Tail>();
    expectTypeOf<string>().not.toExtend<Address>();
    expectTypeOf<string>().not.toExtend<MessageId>();
    expectTypeOf<number>().not.toExtend<Seq>();
  });

  it('[05 §2] Value is the one of @kapsle/client', () => {
    expectTypeOf<Value>().toEqualTypeOf<ClientValue>();
  });

  it("[06 §1] Method, ErrorKind and ResponseError are @kapsle/client's", () => {
    expectTypeOf<Method>().toEqualTypeOf<ClientMethod>();
    expectTypeOf<ErrorKind>().toEqualTypeOf<ClientErrorKind>();
    expectTypeOf<ResponseError>().toEqualTypeOf<ClientResponseError>();
  });

  it('[05 §4] awaiting a CallHandle gives a Response', () => {
    expectTypeOf<Awaited<CallHandle>>().toEqualTypeOf<Response>();
  });

  it('[05 §6] IntrospectAnswer narrows on form', () => {
    expectTypeOf<Extract<IntrospectAnswer, { form: 'full' }>>().toEqualTypeOf<IntrospectionBase>();
    expectTypeOf<
      Extract<IntrospectAnswer, { form: 'change' }>
    >().toEqualTypeOf<IntrospectionChangeBase>();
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

  it('[05 §8] a domain-error needs domainErrorKind, the other kinds do not', () => {
    expectTypeOf<{ kind: 'timeout'; detail: string }>().toExtend<ResponseError>();
    expectTypeOf<{ kind: 'domain-error'; detail: string }>().not.toExtend<ResponseError>();
    expectTypeOf<{
      kind: 'domain-error';
      domainErrorKind: string;
      detail: string;
    }>().toExtend<ResponseError>();
  });
});
