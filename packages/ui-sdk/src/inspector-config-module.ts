import type { VueComponent } from './vue-component.js';

/** What the browser module of an `inspector-config` default-exports (34-02-03 §4). */
export interface InspectorConfigModule {
  /** Props `{ value, schema, issues, readOnly }`, emits `update:value`. It never writes by itself. */
  readonly component: () => Promise<VueComponent>;
}
