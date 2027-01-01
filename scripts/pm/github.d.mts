/** The types of `makeApi`, for the scripts in TypeScript (`scripts/rig`). */

/**
 * REST calls to one repository; a path starts after it: `/issues/42`. An answer that is no success
 * rejects.
 */
export interface Api {
  readonly repo: string;
  get(path: string): Promise<unknown>;
  /** Every page of a list. */
  list(path: string): Promise<unknown[]>;
  post(path: string, body: unknown): Promise<unknown>;
  patch(path: string, body: unknown): Promise<unknown>;
  del(path: string): Promise<unknown>;
}

export function makeApi(options: {
  /** `owner/name` */
  readonly repo: string;
  readonly token: string;
  /** The global one by default. */
  readonly fetch?: typeof fetch;
}): Api;
