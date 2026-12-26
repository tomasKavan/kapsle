import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import type { WireError } from '@kapsle/client';
import {
  millis,
  type ApiId,
  type CalendarClock,
  type Clock,
  type Logger,
} from '@kapsle/module-sdk';
import { z } from 'zod';

import type { UploadOptions } from './upload-options.js';

/** 33 §9 */
const REF_LIFETIME_MS = millis(10 * 60_000);
/** 33 §9: 128 random bits. */
const REF_BYTES = 16;
/** 33 §10 */
const DEFAULT_MAX_BYTES = 50 * 2 ** 20;
/** 33 §10 */
const DEFAULT_MAX_REFS = 2;

const grantRequest = z.object({
  maxBytes: z.number().int().nonnegative(),
  // 33 §9: the form of npm's `integrity`; 64 bytes are 86 base64 digits and two of padding
  sha512: z
    .string()
    .regex(/^sha512-[A-Za-z0-9+/]{86}==$/)
    .optional(),
});

/** What the uploads of one api are built from. */
export interface UploadsContext {
  readonly apiId: ApiId;
  readonly clock: Clock;
  /** For the `exp` of a ref. */
  readonly calendar: CalendarClock;
  readonly log: Logger;
}

/** One ref that has not expired. */
export interface UploadRef {
  readonly ref: string;
  readonly file: string;
  readonly maxBytes: number;
  readonly sha512: string | undefined;
  /** Aborts when the ref is removed. */
  readonly removed: AbortSignal;
  /** Changed by who receives the POST. */
  state: 'empty' | 'arriving' | 'stored';
  /** Of the stored bytes; 0 before. Set by who receives the POST. */
  size: number;
}

export type Granted =
  | { readonly ok: true; readonly body: { readonly ref: string; readonly exp: number } }
  | { readonly ok: false; readonly error: WireError };

/** The uploaded bytes one relayed request carries, until its answer (33 §9). */
export interface UploadHold {
  /** The request is answered: its bytes count no more. */
  free(): void;
  /** Answered `deadline-exceeded`: the bytes of each ref count until that ref is removed. */
  keepUntilRemoved(): void;
}

/** The refs of one session (33 §9). */
export interface SessionUploads {
  /**
   * Counts the bytes of a request, before a file is read. `uses` is how often its payload names each
   * ref; `undefined` when the request would pass the session's `maxBytes` × `maxRefs` in flight.
   */
  hold(uses: ReadonlyMap<string, number>): UploadHold | undefined;
  /** A new ref for the payload of a `$upload` call. */
  grant(payload: unknown): Granted;
  /** The stored bytes; `undefined` for a ref not of this session, expired or without bytes. */
  read(ref: string): Buffer | undefined;
  /** Removes every ref; no new one is granted after it. */
  end(): void;
}

/** The refs and files of one api's uploads (33 §9). */
export interface Uploads {
  session(): SessionUploads;
  find(ref: string): UploadRef | undefined;
  remove(ref: string): void;
  /** Removes a file; a failure is logged. */
  discard(file: string): void;
  /** Has `stop` wait for `receiving`. */
  track(receiving: Promise<void>): Promise<void>;
  /** Removes every ref and file. */
  stop(): Promise<void>;
}

interface Held extends UploadRef {
  /** On the monotonic clock. */
  readonly expires: number;
  readonly controller: AbortController;
  /** The refs of the session that asked. */
  readonly owner: Set<string>;
}

const refused = (error: WireError): Granted => ({ ok: false, error });

/**
 * Builds the uploads of an api and empties its own directory.
 *
 * @throws Error when the directory cannot be emptied or made
 */
export function createUploads(options: UploadOptions, context: UploadsContext): Uploads {
  const { apiId, clock, calendar, log } = context;
  const { maxBytes: largest = DEFAULT_MAX_BYTES, maxRefs = DEFAULT_MAX_REFS } = options;
  const own = path.join(options.dir, apiId);
  // at once, so nothing can be stored before the directory is empty
  rmSync(own, { recursive: true, force: true });
  mkdirSync(own, { recursive: true, mode: 0o700 });

  const refs = new Map<string, Held>();
  const pending = new Set<Promise<void>>();

  const discard = (file: string): void => {
    try {
      rmSync(file, { force: true });
    } catch (error) {
      log.error('upload not removed', error, { file });
    }
  };

  const remove = (ref: string): void => {
    const held = refs.get(ref);
    if (held === undefined) return;
    refs.delete(ref);
    held.owner.delete(ref);
    held.controller.abort();
    // one that is arriving is removed by who writes it
    if (held.state === 'stored') discard(held.file);
  };

  const find = (ref: string): Held | undefined => {
    const held = refs.get(ref);
    if (held === undefined || clock.now() < held.expires) return held;
    // expired, and its timer has not run yet
    remove(ref);
    return undefined;
  };

  const grant = (owner: Set<string>, payload: unknown): Granted => {
    const parsed = grantRequest.safeParse(payload);
    if (!parsed.success) {
      return refused({ kind: 'bad-payload', detail: z.prettifyError(parsed.error) });
    }
    const { maxBytes, sha512 } = parsed.data;
    if (maxBytes > largest) return refused({ kind: 'ws', code: 'upload-too-large' });
    for (const ref of owner) find(ref);
    if (owner.size >= maxRefs) return refused({ kind: 'ws', code: 'upload-limit' });

    const ref = randomBytes(REF_BYTES).toString('base64url');
    const controller = new AbortController();
    refs.set(ref, {
      ref,
      file: path.join(own, ref),
      maxBytes,
      sha512,
      removed: controller.signal,
      state: 'empty',
      size: 0,
      expires: clock.now() + REF_LIFETIME_MS,
      controller,
      owner,
    });
    owner.add(ref);
    clock.sleep(REF_LIFETIME_MS, controller.signal).then(
      () => {
        remove(ref);
      },
      // aborted: removed before it expired
      () => undefined,
    );
    const exp = Math.floor((calendar.now().getTime() + REF_LIFETIME_MS) / 1000);
    return { ok: true, body: { ref, exp } };
  };

  /** {@link SessionUploads.hold} of the session that owns `owner` (33 §9). */
  const holds = (owner: Set<string>): SessionUploads['hold'] => {
    let unanswered = 0;
    /** By ref: what requests answered `deadline-exceeded` carried. */
    const kept = new Map<string, number>();
    const inFlight = (): number => {
      let total = unanswered;
      for (const [ref, bytes] of kept) {
        if (find(ref) === undefined) kept.delete(ref);
        else total += bytes;
      }
      return total;
    };
    return (uses) => {
      const carried = new Map<string, number>();
      let total = 0;
      for (const [ref, times] of uses) {
        const bytes = times * ((owner.has(ref) ? find(ref)?.size : undefined) ?? 0);
        carried.set(ref, bytes);
        total += bytes;
      }
      if (inFlight() + total > largest * maxRefs) return undefined;
      unanswered += total;
      return {
        free() {
          unanswered -= total;
        },
        keepUntilRemoved() {
          unanswered -= total;
          for (const [ref, bytes] of carried) kept.set(ref, (kept.get(ref) ?? 0) + bytes);
        },
      };
    };
  };

  return {
    session() {
      const owner = new Set<string>();
      let ended = false;
      return {
        hold: holds(owner),
        // a request can still be in its hooks when the connection ends
        grant: (payload) =>
          ended ? refused({ kind: 'ws', code: 'connection-lost' }) : grant(owner, payload),
        read(ref) {
          const held = owner.has(ref) ? find(ref) : undefined;
          return held?.state === 'stored' ? readFileSync(held.file) : undefined;
        },
        end() {
          ended = true;
          for (const ref of owner) remove(ref);
        },
      };
    },
    find,
    remove,
    discard,
    async track(receiving) {
      pending.add(receiving);
      try {
        await receiving;
      } finally {
        pending.delete(receiving);
      }
    },
    async stop() {
      for (const ref of refs.keys()) remove(ref);
      await Promise.allSettled(pending);
    },
  };
}
