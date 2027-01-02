import type { AppRoute } from '../app-route.js';
import type { InspectorHost } from '../inspector-host.js';
import { notImplemented } from '../not-implemented.js';

/** Where and with what {@link mountModule} mounts a view. */
export interface MountModuleOptions {
  /** What `useInspector()` returns in the view: a `FakeAppHost` or a `FakeDriverHost`. */
  readonly host: InspectorHost;
  /** Which view: a path as the routes of the module have it. Left out: `''`. */
  readonly path?: string;
  /** An element of the page. */
  readonly into: Element;
}

/** A view on the page. */
export interface MountedModule {
  /** Removes the view; its `onUnmounted` hooks run. */
  unmount(): void;
}

/**
 * Mounts a view of an app or of a driver module as the Inspector does, for the module's own tests in
 * a browser (34-02-03 §6.5). It does not run `background`.
 *
 * ```ts
 * const host = new FakeAppHost({ instance, mounted: true });
 * const view = await mountModule(module, { host, path: 'history', into: document.body });
 * ```
 *
 * @returns once the view is shown. Rejects when no route has the path or its component fails to load.
 */
export function mountModule(
  module: { readonly routes: readonly AppRoute[] },
  options: MountModuleOptions,
): Promise<MountedModule> {
  return notImplemented('mountModule', module, options);
}
