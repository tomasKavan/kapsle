import type { AppRoute } from './app-route.js';
import type { DriverHost } from './driver-host.js';

/** What the browser module of an `inspector-driver` default-exports (34-02-03 §4). */
export interface InspectorDriverModule {
  /** The path `''` is the driver's view. */
  readonly routes: readonly AppRoute[];
  /**
   * Runs at startup, once per driver of its type.
   *
   * @returns the cleanup
   */
  // eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- the cleanup is optional
  background?(host: DriverHost): void | (() => void);
}
