import {
  checkValue,
  ClientError,
  type KapsleClient,
  type LocalizedText,
  type Semantics,
  type Value,
} from '@kapsle/client';
import type { DriverId } from '@kapsle/module-sdk';

import { isEqualValue } from '../is-equal-value.js';
import { isValueArray, isValueObject } from './value-shape.js';

/** One object a ref may name, as `$refs` answers it (09 §3.13). */
export interface RefChoice {
  readonly id: string | number;
  readonly label: LocalizedText;
  /** Where the object sits: `Ground / Hall`. */
  readonly path?: string;
}

/** What came of asking `$refs`. */
export type RefAnswer =
  | { readonly ok: true; readonly choices: readonly RefChoice[] }
  | { readonly ok: false; readonly reason: LocalizedText };

/** The choices of the refs of one form. */
export interface RefSource {
  /** Asks the driver once for the same type and filter. It never rejects. */
  choices(ref: NonNullable<Semantics['ref']>): Promise<RefAnswer>;
}

/**
 * The choices as the driver lists them.
 *
 * @param driverId `undefined`: no driver knows the refs, so nothing is asked and each answer fails
 */
export function createRefSource(
  client: Pick<KapsleClient, 'call'>,
  driverId: DriverId | undefined,
): RefSource {
  const asked = new Map<Ref, Promise<RefAnswer>>();
  return {
    choices: (ref) => {
      if (driverId === undefined) return Promise.resolve(NO_DRIVER);
      const before = [...asked].find(([it]) => isEqualValue(it, ref));
      if (before !== undefined) return before[1];
      const answer = ask(client, driverId, ref).then((now) => {
        // a failure is not kept: after a reconnect the driver may answer
        if (!now.ok) asked.delete(ref);
        return now;
      });
      asked.set(ref, answer);
      return answer;
    },
  };
}

type Ref = NonNullable<Semantics['ref']>;

const NO_DRIVER: RefAnswer = { ok: false, reason: { en: 'No driver lists the choices' } };
const NO_LIST: RefAnswer = { ok: false, reason: { en: 'The driver gave no list of choices' } };

async function ask(
  client: Pick<KapsleClient, 'call'>,
  driverId: DriverId,
  { type, filter }: Ref,
): Promise<RefAnswer> {
  try {
    const payload = filter === undefined ? { type } : { type, filter };
    const choices = parseChoices(await client.call(`${driverId}:$refs`, payload));
    return choices === undefined ? NO_LIST : { ok: true, choices };
  } catch (error) {
    return { ok: false, reason: reasonOf(error) };
  }
}

function reasonOf(error: unknown): string {
  const detail =
    error instanceof ClientError && 'detail' in error.error ? error.error.detail : undefined;
  if (detail !== undefined && detail !== '') return detail;
  return error instanceof Error ? error.message : String(error);
}

/** @returns `undefined` when one of them is no choice */
function parseChoices(answer: Value): readonly RefChoice[] | undefined {
  if (!isValueArray(answer)) return undefined;
  const choices = answer.flatMap((it) => parseChoice(it) ?? []);
  return choices.length === answer.length ? choices : undefined;
}

function parseChoice(answer: Value): RefChoice | undefined {
  if (!isValueObject(answer)) return undefined;
  const { id, label, path } = answer;
  if (typeof id !== 'string' && typeof id !== 'number') return undefined;
  if (label === undefined || !isLocalizedText(label)) return undefined;
  if (path === undefined) return { id, label };
  return typeof path === 'string' ? { id, label, path } : undefined;
}

const isLocalizedText = (value: Value): value is LocalizedText =>
  checkValue({ type: 'primitive', format: 'text' }, value).length === 0;
