import type { AppHost } from './app-host.js';
import type { AppRoute } from './app-route.js';

/** What the browser module of an `inspector-app` default-exports (34-02-03 §4). */
export interface InspectorAppModule<C = unknown> {
  readonly routes: readonly AppRoute[];
  /**
   * Runs at startup, once per instance.
   *
   * @returns the cleanup
   */
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- the cleanup is optional
  background?(host: AppHost<C>): void | (() => void);
}
