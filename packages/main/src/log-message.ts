import type { Level } from '@kapsle/module-sdk';

/**
 * One log call of an instance, as it crosses to `main` (07 §3.2). Plain data: it must survive
 * `structuredClone`.
 */
export interface LogMessage {
  readonly level: Level;
  readonly msg: string;
  /** The fields of every `child()` and of the call itself. */
  readonly fields: Readonly<Record<string, unknown>>;
  /** Only on `error` and `fatal` calls that carry one: already serialized, with `message` and `stack`. */
  readonly err?: Readonly<Record<string, unknown>>;
}
