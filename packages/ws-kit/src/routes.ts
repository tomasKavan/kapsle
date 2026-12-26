/* eslint-disable @typescript-eslint/no-unused-vars -- a stub until the build stage */
import type { HostedExtension } from './hosted-extension.js';
import type { HttpRoute } from './http-route.js';

/** The routes of an api's extensions. */
export interface Routes {
  /** The route of the longest path that matches; `path` has no query (33 §8). */
  match(method: string, path: string): HttpRoute | undefined;
}

/**
 * Collects the routes of the extensions.
 *
 * @throws Error when one extension has a method and path twice, or a path overlaps ws-kit's or
 *   another extension's (33 §8)
 */
export function createRoutes(_extensions: readonly HostedExtension[]): Routes {
  throw new Error('NotImplemented: createRoutes');
}
