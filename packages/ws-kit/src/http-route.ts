/** A route of an extension on the api's listener (33 §8). `Request` and `Response` are the web ones. */
export interface HttpRoute {
  readonly method: 'GET' | 'POST';
  /** A trailing `*` matches the rest, also an empty one: `/ui/*`. */
  readonly path: string;
  /** `ip` is the client's, after `trustedProxies`, as in `Session.upgrade`. */
  handle(req: Request, from: { readonly ip: string }): Promise<Response>;
}
