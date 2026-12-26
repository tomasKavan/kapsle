/** The uploads of an api (33 §9). */
export interface UploadOptions {
  /**
   * `<state dir>/tmp/uploads`, on flash. An api writes only to its own `<apiId>/` under it and
   * empties that at start.
   */
  readonly dir: string;
  /** The largest `maxBytes` of a ref; default 50 MiB (33 §10). */
  readonly maxBytes?: number;
  /** Refs a session holds at once; default 2 (33 §10). */
  readonly maxRefs?: number;
}
