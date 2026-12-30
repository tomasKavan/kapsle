// The answers of the api that are JSON (03 §6.3, 29 §8).
import { randomBytes } from 'node:crypto';

import type { Logger, Response } from '@kapsle/module-sdk';

import type { HttpResponse } from './http-server.js';

/** The error of a failed call. */
export type CallError = Extract<Response, { ok: false }>['error'];

/** 29 §8 */
const STATUS: Readonly<Record<CallError['kind'], number>> = {
  'unknown-address': 404,
  'unsupported-method': 405,
  'bad-payload': 400,
  // Not in the table: it answers an `UNSUBSCRIBE`, which this api never relays.
  'not-subscribed': 500,
  'domain-error': 409,
  'not-ready': 503,
  unreachable: 503,
  'link-down': 503,
  timeout: 504,
  'deadline-exceeded': 504,
  'internal-error': 500,
};

/** A JSON answer. */
export function jsonAnswer(status: number, body: unknown): HttpResponse {
  return {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    body: JSON.stringify(body),
  };
}

/** 500 with a reference only; the detail stays in the log, under it (29 §8). */
export function internalErrorAnswer(log: Logger, detail: string, info?: unknown): HttpResponse {
  const ref = randomBytes(3).toString('hex');
  log.error('internal error', undefined, { ref, detail, info });
  return jsonAnswer(STATUS['internal-error'], { error: 'internal-error', ref });
}

/** A failed call to `main` as an HTTP answer (29 §8). */
export function errorAnswer(log: Logger, error: CallError): HttpResponse {
  if (error.kind === 'internal-error') return internalErrorAnswer(log, error.detail, error.info);
  if (error.kind === 'domain-error') {
    return jsonAnswer(STATUS[error.kind], { error: error.domainErrorKind });
  }
  return jsonAnswer(STATUS[error.kind], { error: error.kind, detail: error.detail });
}
