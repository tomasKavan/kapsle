// The test's own end of the wire: one frame is the length of the body in bytes (uint32, big-endian),
// then the body as UTF-8 JSON. Written apart from the code under test, so both ends cannot be wrong
// in the same way.
import { setImmediate } from 'node:timers/promises';
import { address, driverId, messageId, millis, seq, tail } from '@kapsle/module-sdk';
import type { FakeLogger } from '@kapsle/module-sdk/testing';

import type { LinkEnvelope } from '../link-envelope.js';
import type { LinkHello } from '../link-hello.js';
import type { FakeLinkSocket } from './fake-link-socket.js';

export const apiHello: LinkHello = { v: 1, instanceId: driverId('ws'), instanceType: 'api' };

const target = address(driverId('ext1'), tail('di', '01'));

export const request: LinkEnvelope = {
  v: 1,
  id: messageId('m1'),
  address: target,
  method: 'GET',
  deadline: millis(5_000),
  origin: { instanceId: driverId('ws'), instanceType: 'api' },
};

export const response: LinkEnvelope = {
  v: 1,
  id: messageId('m2'),
  re: messageId('m1'),
  ok: true,
  body: false,
};

export const failure: LinkEnvelope = {
  v: 1,
  id: messageId('m3'),
  re: messageId('m1'),
  ok: false,
  error: { kind: 'unknown-address', detail: 'no such tail' },
};

export const event: LinkEnvelope = {
  v: 1,
  from: driverId('ext1'),
  address: target,
  seq: seq(1),
  value: true,
};

/** A frame around `body`, which need not be JSON. */
export function frameOfText(body: string): Uint8Array {
  const bytes = Buffer.from(body, 'utf8');
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32BE(bytes.length);
  return Buffer.concat([prefix, bytes]);
}

export function frameOf(message: unknown): Uint8Array {
  return frameOfText(JSON.stringify(message));
}

/** Every message in the bytes written to `socket`. */
export function written(socket: FakeLinkSocket | undefined): unknown[] {
  if (socket === undefined) throw new Error('no such connection');
  let rest = Buffer.concat(socket.written);
  const messages: unknown[] = [];
  while (rest.length > 0) {
    const end = 4 + rest.readUInt32BE(0);
    if (end > rest.length) throw new Error('a frame was written only in part');
    const message: unknown = JSON.parse(rest.subarray(4, end).toString('utf8'));
    messages.push(message);
    rest = rest.subarray(end);
  }
  return messages;
}

/** What was logged: the level and the fields of each entry. */
export function logged(log: FakeLogger): Record<string, unknown>[] {
  return log.entries.map(({ level, fields }) => ({ level, ...fields }));
}

/** Lets pending promises and close reports run. No time is waited. */
export async function flush(): Promise<void> {
  await setImmediate();
}

/** Bodies that are JSON and neither a hello nor an envelope. */
export const notEnvelopes: readonly (readonly [string, unknown])[] = [
  ['null', null],
  ['a number', 7],
  ['an array', []],
  ['an empty object', {}],
  ['only a version', { v: 1 }],
  ['a second hello', apiHello],
  ['a request of another version', { ...request, v: 2 }],
  ['a request with an unknown method', { ...request, method: 'DELETE' }],
  ['a request without a deadline', { ...request, deadline: undefined }],
  ['a response without `re`', { ...response, re: undefined }],
  ['a failed response without `error`', { v: 1, id: 'm2', re: 'm1', ok: false }],
  ['an event without `seq`', { ...event, seq: undefined }],
];
