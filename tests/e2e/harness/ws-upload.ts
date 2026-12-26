/** The client side of an upload: the `$upload` call, the HTTP POST and the files (33 §9). */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { request, type ClientRequest, type IncomingMessage } from 'node:http';
import path from 'node:path';

import type { Method } from '@kapsle/client';
import { millis, type ApiId } from '@kapsle/module-sdk';
import type { FakeClock } from '@kapsle/module-sdk/testing';
import { expect, onTestFinished } from 'vitest';
import { z } from 'zod';

import { echo, openSession, roundTrip, startListener, type ListenerSetup } from './ws.js';

/** 33 §11: the clock passes one ping at most in one step. */
const PING_MS = 30_000;

export type Session = Awaited<ReturnType<typeof openSession>>;

export interface UploadApi {
  readonly port: number;
  readonly clock: FakeClock;
  readonly stop: () => Promise<void>;
  /** A new session. Open every one before the first `pass`. */
  open(): Promise<Session>;
  /** Moves the clock; every session of `open` still open answers the pings on the way. */
  pass(ms: number): Promise<void>;
}

/** A listener that takes uploads, with `echo` and then the extensions of `setup`. */
export async function startUploadApi(setup: ListenerSetup): Promise<UploadApi> {
  const { port, clock, stop } = await startListener({
    ...setup,
    extensions: [echo, ...(setup.extensions ?? [])],
  });
  const sessions: Session[] = [];
  const open = async (): Promise<Session> => {
    const session = await openSession(port);
    sessions.push(session);
    return session;
  };
  let passed = 0;
  const pass = async (ms: number): Promise<void> => {
    const target = passed + ms;
    while (passed < target) {
      const ping = (Math.floor(passed / PING_MS) + 1) * PING_MS;
      const next = Math.min(ping, target);
      await clock.advance(millis(next - passed));
      passed = next;
      if (next !== ping) continue;
      for (const session of sessions) {
        if (session.socket.readyState !== session.socket.OPEN) continue;
        await session.pings.next();
        // the pong left before this message, so the server has read it
        await roundTrip(session);
      }
    }
  };
  return { port, clock, stop, open, pass };
}

let sent = 0;
const reSchema = z.looseObject({ re: z.string() });

/** Sends one request; resolves with its response. */
export async function ask(
  session: Session,
  address: string,
  payload?: unknown,
  method: Method = 'CALL',
): Promise<unknown> {
  sent += 1;
  const id = `u${String(sent)}`;
  session.send({ id, address, method, payload });
  for (;;) {
    const frame = await session.messages.next();
    if (reSchema.safeParse(frame).data?.re === id) return frame;
  }
}

const grantSchema = z.object({
  ok: z.literal(true),
  body: z.strictObject({ ref: z.string(), exp: z.number() }),
});

/** A granted `$upload`. */
export async function grant(
  session: Session,
  maxBytes = 1024,
  sha512?: string,
): Promise<{ readonly ref: string; readonly exp: number }> {
  return grantSchema.parse(await ask(session, '$upload', { maxBytes, sha512 })).body;
}

/** A ref with its bytes stored. */
export async function stored(api: UploadApi, session: Session, bytes: Uint8Array): Promise<string> {
  const { ref } = await grant(session, bytes.length);
  expect((await post(api.port, ref, bytes)).status).toBe(200);
  return ref;
}

/** `sha512-<base64>`, the form of npm's `integrity`. */
export function integrity(bytes: Uint8Array): string {
  return `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
}

export interface PostAnswer {
  readonly status: number;
  /** The parsed JSON of a 200, else `undefined`. */
  readonly body: unknown;
}

function answerOf(req: ClientRequest): Promise<PostAnswer> {
  const answer = new Promise<PostAnswer>((resolve, reject) => {
    req.on('response', (res: IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const status = res.statusCode ?? 0;
        const text = Buffer.concat(chunks).toString('utf8');
        const body: unknown = status === 200 ? JSON.parse(text) : undefined;
        resolve({ status, body });
      });
    });
    // After the answer, a server may drop the rest of a body it refused.
    req.on('error', reject);
  });
  // a request that the test cuts gets no answer
  answer.catch(() => undefined);
  return answer;
}

/** A `POST /upload`, dropped at the end of the test if still open. */
function upload(
  port: number,
  ref: string | undefined,
  headers: Readonly<Record<string, string>>,
): ClientRequest {
  const req = request({
    host: '127.0.0.1',
    port,
    method: 'POST',
    path: '/upload',
    headers: { ...(ref === undefined ? {} : { 'x-kapsle-upload': ref }), ...headers },
    agent: false,
  });
  onTestFinished(() => {
    req.destroy();
  });
  return req;
}

/** One POST of `bytes`; `chunked` sends it without `Content-Length`. */
export function post(
  port: number,
  ref: string | undefined,
  bytes: Uint8Array,
  chunked = false,
): Promise<PostAnswer> {
  const framing: Record<string, string> = chunked
    ? { 'transfer-encoding': 'chunked' }
    : { 'content-length': String(bytes.length) };
  const req = upload(port, ref, framing);
  const answer = answerOf(req);
  req.end(bytes);
  return answer;
}

export interface Arriving {
  /** Sends the rest. */
  finish(): Promise<PostAnswer>;
  /** Drops the connection. */
  cut(): void;
}

/** A POST of which the server has the headers, and the client has sent the first half. */
export async function startPost(port: number, ref: string, bytes: Uint8Array): Promise<Arriving> {
  const half = Math.floor(bytes.length / 2);
  const req = upload(port, ref, {
    'content-length': String(bytes.length),
    expect: '100-continue',
  });
  const answer = answerOf(req);
  const continued = new Promise<void>((resolve, reject) => {
    req.once('continue', resolve);
    req.once('error', reject);
  });
  req.flushHeaders();
  await continued;
  await new Promise((resolve) => req.write(bytes.subarray(0, half), resolve));
  return {
    finish: () => {
      req.end(bytes.subarray(half));
      return answer;
    },
    cut: () => {
      req.destroy();
    },
  };
}

/** The contents of the files of one api; none when it has no directory. */
export async function uploadedFiles(dir: string, api: ApiId): Promise<Buffer[]> {
  const own = path.join(dir, api);
  const entries = await readdir(own, { recursive: true, withFileTypes: true }).catch(
    (error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    },
  );
  const files = entries.filter((entry) => entry.isFile());
  return Promise.all(files.map((file) => readFile(path.join(file.parentPath, file.name))));
}
