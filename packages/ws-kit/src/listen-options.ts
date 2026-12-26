import type { TlsFiles } from './tls-files.js';

/** Where a listener binds (29 §9). The defaults are in each api's config. */
export interface ListenOptions {
  readonly host: string;
  /** 0 takes a free port. */
  readonly port: number;
  /** Absent: plain HTTP. */
  readonly tls?: TlsFiles;
}
