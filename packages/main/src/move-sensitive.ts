import type { PluginRegistry, Value } from '@kapsle/module-sdk';

export interface MoveSensitiveInput {
  /** Holds the dynamic file, the revision copies and the secrets file. */
  readonly stateDir: string;
  /** The dynamic file as read; `undefined` when there is none or it does not parse. */
  readonly content: Value | undefined;
  /** Tells which members are `sensitive`. */
  readonly registry: PluginRegistry;
}

/** `content` is what the dynamic file holds now. */
export type MoveSensitive =
  | { readonly ok: true; readonly content: Value | undefined }
  | {
      readonly ok: false;
      readonly kind: 'secrets-unreadable' | 'write-failed';
      readonly content: Value | undefined;
      /** The revisions whose copy still holds a plain value (03 §2.2). */
      readonly unmoved: readonly number[];
    };

/**
 * Moves every plain value of a `sensitive` member to the secrets file, out of the dynamic file and
 * every kept revision copy (03 §4), in the order of 03 §5.2. The same value of the same member gets
 * one ref. No revision is added and a copy keeps its modification time. A value that cannot be
 * stored stays.
 */
export function moveSensitive(input: MoveSensitiveInput): Promise<MoveSensitive> {
  // the content is not named: it may hold secrets
  throw new Error(`NotImplemented: moveSensitive(${input.stateDir}, ${typeof input.registry})`);
}
