import { describe, expect, it } from 'vitest';

import { isLinkEnvelope } from './link-envelope.js';
import { event, failure, request, response } from './testing/link-frame-fixtures.js';

const withError = (error: unknown): unknown => ({ ...failure, error });

describe('what a frame may carry after the hello', () => {
  it.each([
    [
      'a request with payload, options and an end client',
      {
        ...request,
        method: 'SET',
        payload: 21.5,
        options: { returnFields: ['value'] },
        origin: { instanceId: 'ws', instanceType: 'api', client: 'session 7' },
      },
    ],
    ['a request with no time left', { ...request, deadline: 0 }],
    [
      'a domain error',
      withError({ kind: 'domain-error', domainErrorKind: 'no-such-key', detail: 'k' }),
    ],
    ['an error with info', withError({ kind: 'timeout', detail: 'slow', info: { tries: 3 } })],
    ['a null body', { ...response, body: null }],
    ['a null value', { ...event, value: null }],
  ])('[05 §11] %s is accepted', (_name, frame) => {
    expect(isLinkEnvelope(frame)).toBe(true);
  });

  it.each([
    'unknown-address',
    'unsupported-method',
    'bad-payload',
    'not-subscribed',
    'not-ready',
    'unreachable',
    'timeout',
    'deadline-exceeded',
    'link-down',
    'internal-error',
  ])('[05 §11] an error of kind %s is accepted', (kind) => {
    expect(isLinkEnvelope(withError({ kind, detail: 'x' }))).toBe(true);
  });

  it.each([
    ['an error of an unknown kind', withError({ kind: 'oops', detail: 'x' })],
    ['an error kind from the prototype', withError({ kind: 'toString', detail: 'x' })],
    ['a domain error without its kind', withError({ kind: 'domain-error', detail: 'x' })],
    ['an error without detail', withError({ kind: 'timeout' })],
    ['a successful response without a body', { ...response, body: undefined }],
    ['an event without a value', { ...event, value: undefined }],
    ['an event with a negative seq', { ...event, seq: -1 }],
    ['an event from no instance id', { ...event, from: 'a b:c' }],
    ['an address without a driver', { ...request, address: 'di.01' }],
    ['an address with an empty driver', { ...request, address: ':di.01' }],
    ['an address of a driver that is no id', { ...request, address: 'a b:di.01' }],
    ['a negative time left', { ...request, deadline: -1 }],
    ['options that are a list', { ...request, options: [] }],
    ['options that are null', { ...request, options: null }],
    ['options that are no object', { ...request, options: 'all' }],
    ['a request without an origin', { ...request, origin: undefined }],
    ['an empty id', { ...request, id: '' }],
  ])('[05 §11] %s is refused', (_name, frame) => {
    expect(isLinkEnvelope(frame)).toBe(false);
  });
});
