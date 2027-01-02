import type { InspectorHost } from './inspector-host.js';

/**
 * The host of the module this component belongs to (34-02-03 §5). Call it in `setup`.
 *
 * `H` is the kind of that host, which only the module knows: `AppHost<SolarConfig>` in a view of an
 * app, `DriverHost` in one of a driver.
 *
 * @throws outside a component the Inspector mounted
 */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- as `inject` of Vue
export function useInspector<H extends InspectorHost = InspectorHost>(): H {
  throw new Error('NotImplemented: useInspector');
}
