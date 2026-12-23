import type { GroupId } from './group.js';

/** How a device is shown; neither changes its address (09 §3.6). */
export interface BindOptions {
  /** The name printed on the hardware, such as `RO2.1`. */
  readonly label?: string;
  /** A group defined before (09 §3.8). */
  readonly group?: GroupId;
}
