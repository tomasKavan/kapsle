import { EventEmitter } from 'node:events';
import { hostname } from 'node:os';

import { millis, type Clock, type Logger, type Millis } from '@kapsle/module-sdk';
import Bonjour from 'bonjour-service';

import type { MdnsAdvertiser } from './mdns-advertiser.js';

/** Our choice: the library probes and announces within about 1 s. */
const ANNOUNCE_DEADLINE_MS = millis(5000);
/** Our choice: a goodbye and a socket close are local calls, and a stop must not hang on them. */
const CLOSE_DEADLINE_MS = millis(1000);

/**
 * bonjour-service never listens for the `error` of its multicast-dns socket, so a taken port 5353
 * would end the process, and it offers no public way to the socket. Remove when the library handles
 * that event or passes it to its error callback.
 */
function onMulticastError(bonjour: Bonjour, listener: (err: unknown) => void): void {
  const server: unknown = Reflect.get(bonjour, 'server');
  const mdns: unknown =
    typeof server === 'object' && server !== null ? Reflect.get(server, 'mdns') : undefined;
  if (!(mdns instanceof EventEmitter)) throw new Error('bonjour-service has no multicast socket');
  mdns.on('error', listener);
  mdns.on('warning', listener);
}

/** Calls `expired` after `ms`, unless the returned function cancels it first. */
function after(clock: Clock, ms: Millis, expired: () => void): () => void {
  const cancelled = new AbortController();
  // rejects only when cancelled
  clock.sleep(ms, cancelled.signal).then(expired, () => undefined);
  return () => {
    cancelled.abort();
  };
}

/** Settles when `start` calls `done`, or after the close deadline; never rejects. */
function closing(
  clock: Clock,
  log: Logger,
  step: string,
  start: (done: (err?: unknown) => void) => void,
): Promise<void> {
  return new Promise((resolve) => {
    const cancel = after(clock, CLOSE_DEADLINE_MS, () => {
      log.warn(`mDNS ${step} timed out`);
      resolve();
    });
    start((err) => {
      cancel();
      if (err instanceof Error) log.error(`mDNS ${step} failed`, err);
      resolve();
    });
  });
}

/** The advertiser of `_kapsle._tcp` on the network, under the instance name `name` (33 §8). */
export function createMdnsAdvertiser(name: string, clock: Clock, log: Logger): MdnsAdvertiser {
  return {
    advertise(port, txt) {
      // A missing interface repeats every few seconds, so each message is logged once.
      const seen = new Set<string>();
      const report = (err: unknown): void => {
        const reason = err instanceof Error ? err.message : String(err);
        if (seen.has(reason)) return;
        seen.add(reason);
        log.error('mDNS multicast failed', err);
      };
      const bonjour = new Bonjour({}, report);
      onMulticastError(bonjour, report);

      const service = bonjour.publish({
        name,
        type: 'kapsle',
        port,
        txt: { ...txt },
        // The library's default has no `.local`, which mDNS clients cannot resolve.
        host: `${hostname().replace(/\..*$/, '')}.local`,
      });
      // A name already taken on the network only shows as a missing `up`.
      const announced = after(clock, ANNOUNCE_DEADLINE_MS, () => {
        log.warn('mDNS service was not announced', { name });
      });
      service.once('up', announced);

      const withdraw = async (): Promise<void> => {
        announced();
        await closing(clock, log, 'goodbye', (done) => {
          bonjour.unpublishAll(done);
        });
        await closing(clock, log, 'socket close', (done) => {
          bonjour.destroy(done);
        });
      };
      let withdrawn: Promise<void> | undefined;
      return Promise.resolve(() => (withdrawn ??= withdraw()));
    },
  };
}
