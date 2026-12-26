import type { ApiId, Clock, Logger } from '@kapsle/module-sdk';

import type { UploadOptions } from './upload-options.js';

/** What the uploads of one api are built from. */
export interface UploadsContext {
  readonly apiId: ApiId;
  readonly clock: Clock;
  readonly log: Logger;
}

/**
 * The refs and files of one api's uploads (33 §9).
 *
 * @throws Error `NotImplemented`: a stub until the build stage
 */
export function createUploads(options: UploadOptions, context: UploadsContext): never {
  throw new Error(`NotImplemented: uploads of ${context.apiId} in ${options.dir}`);
}
