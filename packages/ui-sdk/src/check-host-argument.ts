import { argumentShapes } from './argument-shapes.js';
import { checkArgument } from './check-argument.js';

/** A call of a host whose argument is checked as a whole, as the error names it (34-02-03 §5). */
export type HostCall =
  | 'notify'
  | 'confirm'
  | 'menu.setLabel'
  | 'page.title'
  | 'page.crumbs'
  | 'page.actions'
  | 'page.banner';

/**
 * Checks what a plugin gave to `call`, for the host of the page and for the fakes. An optional member
 * that is `undefined` counts as absent. `update` of a notification has `updateNotification`.
 *
 * @throws when it does not fit the type of `call`, has a text without `en`, or is a notification with
 *   a member its mode may not have. The message names the call and the member:
 *   `page.actions: [0].label: …`
 */
export function checkHostArgument(call: HostCall, argument: unknown): void {
  checkArgument(call, argumentShapes[call], argument);
}
