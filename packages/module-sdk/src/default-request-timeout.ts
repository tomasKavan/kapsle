import { millis, type Millis } from './millis.js';

/** How long a request waits when its caller gives no deadline (#175). */
export const defaultRequestTimeout: Millis = millis(5000);
