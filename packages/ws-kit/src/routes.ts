import type { HostedExtension } from './hosted-extension.js';
import type { HttpRoute } from './http-route.js';

/** ws-kit's own paths, taken for every method (33 §8). */
const RESERVED_PATHS = ['/ws', '/upload', '/health'];

/** The routes of an api's extensions. */
export interface Routes {
  /** The route of the longest path that matches; `path` has no query (33 §8). */
  match(method: string, path: string): HttpRoute | undefined;
}

/** A trailing `*` matches the rest, also an empty one. */
function covers(pattern: string, path: string): boolean {
  return pattern.endsWith('*') ? path.startsWith(pattern.slice(0, -1)) : pattern === path;
}

/** Two patterns overlap when one covers the other, read as a path. */
function overlap(first: string, second: string): boolean {
  return covers(first, second) || covers(second, first);
}

/**
 * Collects the routes of the extensions.
 *
 * @throws Error when one extension has a method and path twice, or a path overlaps ws-kit's or
 *   another extension's (33 §8)
 */
export function createRoutes(extensions: readonly HostedExtension[]): Routes {
  const claimed: { readonly id: string; readonly route: HttpRoute }[] = [];
  for (const { id, extension } of extensions) {
    for (const route of extension.httpRoutes?.() ?? []) {
      const { method, path } = route;
      const reserved = RESERVED_PATHS.find((own) => covers(path, own));
      if (reserved !== undefined) {
        throw new Error(`Route ${path} of extension ${id} overlaps ws-kit's ${reserved}`);
      }
      const taken = claimed.find((other) =>
        other.id === id
          ? other.route.method === method && other.route.path === path
          : overlap(other.route.path, path),
      );
      if (taken !== undefined) {
        throw new Error(
          `Route ${method} ${path} of extension ${id} overlaps ` +
            `${taken.route.method} ${taken.route.path} of extension ${taken.id}`,
        );
      }
      claimed.push({ id, route });
    }
  }
  // Exact paths first, then the longest: the first that covers a path wins.
  const routes = claimed
    .map(({ route }) => route)
    .sort(
      (a, b) =>
        Number(a.path.endsWith('*')) - Number(b.path.endsWith('*')) ||
        b.path.length - a.path.length,
    );
  return {
    match: (method, path) =>
      routes.find((route) => route.method === method && covers(route.path, path)),
  };
}
