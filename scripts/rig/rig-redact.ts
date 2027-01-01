import type { Hidden } from './rig-results.ts';

/** Gives the text without what must not be public. */
export type Redact = (text: string) => string;

/**
 * Replaces what identifies the rig (test-rig/03 §6), in any letter case, a longer value before one
 * that is a part of it:
 *
 *     address         [address]   those of `hide`, a MAC also with `-`; any other by its form
 *     host name       [host]
 *     serial number   [serial]
 *     1-Wire ROM id   [sensor]    by its form: `28-…`, `28.…`, 16 hex digits
 *
 * Commit ids, times, issue numbers and the names of the rig, `MC.02.RO.21`, stay. Redact first and
 * cut after: half of a value is not found any more.
 */
export function createRedact(hide: Hidden): Redact {
  throw new Error(`NotImplemented: createRedact of ${String(hide.addresses.length)} addresses`);
}

/**
 * The host names and serial numbers that could not be read: `serial number of MC.02`. With one, no
 * log line, test message or text of the Analyst may be posted, since nothing can find the value in
 * it. An address is no reason: it is found by its form. An error message in `hide.unread` is left out.
 */
export function unreadNames(hide: Hidden): readonly string[] {
  throw new Error(`NotImplemented: unreadNames of ${String(hide.unread.length)}`);
}
