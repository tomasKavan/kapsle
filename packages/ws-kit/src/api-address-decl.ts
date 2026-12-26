import type { Privilege } from '@kapsle/module-sdk';

/** Addresses an extension answers, under `$ext.<its id>.` (33 §7). */
export interface ApiAddressDecl {
  /** A trailing `*` matches one or more segments. */
  readonly pattern: string;
  readonly methods: readonly ('GET' | 'SET' | 'CALL' | 'SUBSCRIBE')[];
  /** Absent: the defaults of 09 §3.2. */
  readonly access?: {
    readonly read?: Privilege;
    readonly write?: Privilege;
    readonly call?: Privilege;
  };
  /** Serves only the caller's own data: any signed-in user, no grant (30 §5.3). */
  readonly self?: true;
}
