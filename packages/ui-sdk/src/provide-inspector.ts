import type { InspectorHost } from './inspector-host.js';

/**
 * Makes `host` the one `useInspector()` returns in every component below the calling one. For the
 * component that mounts the views of a module; call it in `setup`.
 */
export function provideInspector(host: InspectorHost): void {
  throw new Error(`NotImplemented: provideInspector of ${typeof host}`);
}
