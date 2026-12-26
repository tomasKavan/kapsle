import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type {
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

// Records, so that a member added to a union does not compile until it is listed here.
const METHODS: Record<Method, true> = {
  GET: true,
  SET: true,
  CALL: true,
  SUBSCRIBE: true,
  UNSUBSCRIBE: true,
};

const PROOF_KINDS: Record<WireProof['kind'], true> = {
  uv: true,
  pin: true,
  ack: true,
  password: true,
};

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

function keys<K extends string>(record: Record<K, true>): K[] {
  return Object.keys(record).filter((key): key is K => Object.hasOwn(record, key));
}

// Any JSON value. JSON has no NaN, Infinity or -0, so no message can hold one.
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

const jsonRecords = fc.dictionary(fc.string(), json, { maxKeys: 4, noNullPrototype: true });

/** The keys an extension adds to a message, without the ones the message declares itself. */
function otherKeys(...declared: string[]): fc.Arbitrary<Record<string, Value>> {
  return jsonRecords.map((record) =>
    Object.fromEntries(Object.entries(record).filter(([key]) => !declared.includes(key))),
  );
}

const clientHellos: fc.Arbitrary<ClientHello> = fc
  .tuple(
    otherKeys('type', 'v', 'client'),
    fc.record(
      { type: fc.constant('hello' as const), v: fc.constant(1 as const), client: fc.string() },
      { requiredKeys: ['type', 'v'], noNullPrototype: true },
    ),
  )
  .map(([extra, hello]) => ({ ...extra, ...hello }));

const limits: fc.Arbitrary<Limits> = fc.record(
  {
    maxMessageBytes: fc.nat(),
    maxSubscriptions: fc.nat(),
    defaultTimeoutMs: fc.nat(),
    maxTimeoutMs: fc.nat(),
  },
  { noNullPrototype: true },
);

const serverHellos: fc.Arbitrary<ServerHello> = fc.record(
  {
    type: fc.constant('hello' as const),
    v: fc.constant(1 as const),
    apiId: fc.string(),
    kapsleVersion: fc.string(),
    session: fc.string(),
    limits,
  },
  { noNullPrototype: true },
);

function proofs(kind: WireProof['kind']): fc.Arbitrary<WireProof> {
  return fc.record(
    {
      nonce: fc.string(),
      kind: fc.constant(kind),
      keyId: fc.string(),
      sig: fc.string(),
      pin: fc.string(),
      password: fc.string(),
    },
    { requiredKeys: ['nonce', 'kind'], noNullPrototype: true },
  );
}

function requests(
  method: fc.Arbitrary<Method>,
  proof: fc.Arbitrary<WireProof>,
): fc.Arbitrary<WireRequest> {
  return fc.record(
    {
      id: fc.string(),
      address: fc.string(),
      method,
      payload: json,
      options: jsonRecords,
      timeoutMs: fc.nat(),
      proof,
    },
    { requiredKeys: ['id', 'address', 'method'], noNullPrototype: true },
  );
}

function responseErrors(kind: ErrorKind): fc.Arbitrary<ResponseError> {
  if (kind === 'domain-error') {
    return fc.record(
      {
        kind: fc.constant(kind),
        domainErrorKind: fc.string(),
        detail: fc.string(),
        info: json,
      },
      { requiredKeys: ['kind', 'domainErrorKind', 'detail'], noNullPrototype: true },
    );
  }
  return fc.record(
    { kind: fc.constant(kind), detail: fc.string(), info: json },
    { requiredKeys: ['kind', 'detail'], noNullPrototype: true },
  );
}

const driverErrors: fc.Arbitrary<WireError> = fc
  .constantFrom<ErrorKind>('domain-error', ...keys(OTHER_KINDS))
  .chain(responseErrors);

const internalErrors: fc.Arbitrary<WireError> = fc.record(
  { kind: fc.constant('internal-error' as const), ref: fc.string() },
  { noNullPrototype: true },
);

const refusals: fc.Arbitrary<WireError> = fc.record(
  { kind: fc.string(), code: fc.string(), detail: fc.string() },
  { requiredKeys: ['kind', 'code'], noNullPrototype: true },
);

const wireErrors: fc.Arbitrary<WireError> = fc.oneof(driverErrors, internalErrors, refusals);

const okResponses: fc.Arbitrary<WireResponse> = fc.record(
  { re: fc.string(), ok: fc.constant(true as const), body: json },
  { noNullPrototype: true },
);

function errorResponses(error: fc.Arbitrary<WireError>): fc.Arbitrary<WireResponse> {
  return fc.record(
    { re: fc.string(), ok: fc.constant(false as const), error },
    { noNullPrototype: true },
  );
}

const events: fc.Arbitrary<WireEvent> = fc.record(
  { address: fc.string(), seq: fc.nat(), value: json, error: wireErrors },
  { requiredKeys: ['address'], noNullPrototype: true },
);

const controls: fc.Arbitrary<Control> = fc
  .tuple(otherKeys('type'), fc.string())
  .map(([extra, type]) => ({ ...extra, type }));

async function roundTrips(messages: fc.Arbitrary<unknown>): Promise<void> {
  await fc.assert(
    fc.property(messages, (message) => {
      const received: unknown = JSON.parse(JSON.stringify(message));
      expect(received).toStrictEqual(message);
    }),
  );
}

describe('[33 §13] every wire message of §2 and §3 round-trips through JSON unchanged', () => {
  it('[33 §13] a client hello, with and without client and extension keys', async () => {
    await roundTrips(clientHellos);
  });

  it('[33 §13] a server hello with its limits', async () => {
    await roundTrips(serverHellos);
  });

  it.each(keys(METHODS))(
    '[33 §13] a %s request, optional fields set and absent',
    async (method) => {
      await roundTrips(
        requests(fc.constant(method), fc.constantFrom(...keys(PROOF_KINDS)).chain(proofs)),
      );
    },
  );

  it.each(keys(PROOF_KINDS))('[33 §13] a request with a %s proof', async (kind) => {
    await roundTrips(requests(fc.constantFrom(...keys(METHODS)), proofs(kind)));
  });

  it('[33 §13] an ok response', async () => {
    await roundTrips(okResponses);
  });

  it.each([
    ['a ResponseError', driverErrors],
    ['an internal-error with ref', internalErrors],
    ['a refusal', refusals],
  ])('[33 §13] an error response with %s', async (_form, error) => {
    await roundTrips(errorResponses(error));
  });

  it('[33 §13] an event, optional fields set and absent', async () => {
    await roundTrips(events);
  });

  it('[33 §13] a control message', async () => {
    await roundTrips(controls);
  });
});
