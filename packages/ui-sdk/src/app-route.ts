import type { VueComponent } from './vue-component.js';

/** The part of vue-router's `RouteRecordRaw` a plugin may use (34-02-03 §5). */
export interface AppRoute {
  /** Relative to the namespace of the app or the driver (34-02-03 §9). */
  readonly path: string;
  readonly name?: string;
  /** Lazy: a chunk of its own. */
  readonly component: () => Promise<VueComponent>;
  readonly children?: readonly AppRoute[];
}
