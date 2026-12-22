import type { Value } from '@kapsle/client';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { address, tail, type Address } from './address.js';
import { apiId } from './api-id.js';
import { deadlineAt } from './deadline.js';
import { driverId, type DriverId } from './driver-id.js';
import type { Envelope, Event, Method, Origin, Request, Response } from './envelope.js';
import type { ErrorKind } from './error-kind.js';
import { messageId, type MessageId } from './message-id.js';
import { seq } from './seq.js';

const METHODS: readonly Method[] = ['GET', 'SET', 'CALL', 'SUBSCRIBE', 'UNSUBSCRIBE'];

// A `Record` so that a kind added to `ErrorKind` does not compile until it is listed here.
const OTHER_KINDS: Record<Exclude<ErrorKind, 'domain-error'>, true> = {
  'unknown-address': true,
  'unsupported-method': true,
  'bad-payload': true,
  'not-subscribed': true,
  'not-ready': true,
  unreachable: true,
  timeout: true,
  'deadline-exceeded': true,
  'link-down': true,
  'internal-error': true,
};

function isOtherKind(kind: string): kind is Exclude<ErrorKind, 'domain-error'> {
  return Object.hasOwn(OTHER_KINDS, kind);
}

// Any JSON value. JSON has no NaN, Infinity or -0, so no envelope can hold one.
const { json } = fc.letrec<{ json: Value }>((tie) => ({
  json: fc.oneof(
    { depthSize: 'small' },
    fc.constant(null),
    fc.boolean(),
    fc.double({ noNaN: true, noDefaultInfinity: true }).filter((value) => !Object.is(value, -0)),
    fc.string(),
    fc.array(tie('json'), { maxLength: 4 }),
    fc.dictionary(fc.string(), tie('json'), { maxKeys: 4, noNullPrototype: true }),
  ),
}));

const word = fc.stringMatching(/^[A-Za-z0-9_-]{1,12}$/);
const driverIds: fc.Arbitrary<DriverId> = word.map((value) => driverId(value));
const messageIds: fc.Arbitrary<MessageId> = word.map((value) => messageId(value));
const addresses: fc.Arbitrary<Address> = fc
  .tuple(driverIds, fc.array(word, { minLength: 1, maxLength: 4 }))
  .map(([id, segments]) => address(id, tail(...segments)));

const origins: fc.Arbitrary<Origin> = fc.record(
  {
    instanceId: fc.oneof(
      driverIds,
      word.map((value) => apiId(value)),
    ),
    instanceType: fc.constantFrom('driver', 'api'),
    client: fc.string(),
  },
  { requiredKeys: ['instanceId', 'instanceType'], noNullPrototype: true },
);

function requests(method: Method): fc.Arbitrary<Request> {
  return fc.record(
    {
      v: fc.constant(1),
      id: messageIds,
      address: addresses,
      method: fc.constant(method),
      payload: json,
      options: fc.dictionary(fc.string(), json, { noNullPrototype: true }),
      deadline: fc.nat().map((at) => deadlineAt(at)),
      origin: origins,
    },
    {
      requiredKeys: ['v', 'id', 'address', 'method', 'deadline', 'origin'],
      noNullPrototype: true,
    },
  );
}

const okResponses: fc.Arbitrary<Response> = fc.record(
  {
    v: fc.constant(1),
    id: messageIds,
    re: messageIds,
    ok: fc.constant(true),
    body: json,
  },
  { noNullPrototype: true },
);

function errorResponses(kind: ErrorKind): fc.Arbitrary<Response> {
  const error = isOtherKind(kind)
    ? fc.record(
        { kind: fc.constant(kind), detail: fc.string(), info: json },
        { requiredKeys: ['kind', 'detail'], noNullPrototype: true },
      )
    : fc.record(
        {
          kind: fc.constant('domain-error' as const),
          domainErrorKind: fc.string(),
          detail: fc.string(),
          info: json,
        },
        { requiredKeys: ['kind', 'domainErrorKind', 'detail'], noNullPrototype: true },
      );
  return fc.record(
    { v: fc.constant(1), id: messageIds, re: messageIds, ok: fc.constant(false), error },
    { noNullPrototype: true },
  );
}

const events: fc.Arbitrary<Event> = fc.record(
  {
    v: fc.constant(1),
    from: driverIds,
    address: addresses,
    seq: fc.nat().map((value) => seq(value)),
    value: json,
  },
  { noNullPrototype: true },
);

function roundTrips(envelopes: fc.Arbitrary<Envelope>): Promise<void> {
  return fc.assert(
    fc.property(envelopes, (envelope) => {
      const received: unknown = JSON.parse(JSON.stringify(envelope));
      expect(received).toStrictEqual(envelope);
    }),
  );
}

describe('[05 §13] every Envelope variant round-trips through JSON unchanged', () => {
  it.each(METHODS)('[05 §13] a %s request, optional fields set and absent', async (method) => {
    await roundTrips(requests(method));
  });

  it('[05 §13] an ok response', async () => {
    await roundTrips(okResponses);
  });

  it.each<ErrorKind>(['domain-error', ...Object.keys(OTHER_KINDS).filter(isOtherKind)])(
    '[05 §13] an error response of kind %s, with and without info',
    async (kind) => {
      await roundTrips(errorResponses(kind));
    },
  );

  it('[05 §13] an event', async () => {
    await roundTrips(events);
  });
});
