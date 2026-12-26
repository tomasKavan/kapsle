/* eslint-disable @typescript-eslint/no-unused-vars -- a stub until the build stage */
import type { ApiId } from '@kapsle/module-sdk';

import type { HostedExtension } from './hosted-extension.js';

/** The TXT record of an api: `apiId`, `v`, `path` and every extension's `mdnsTxt()` (33 §8). */
export function mdnsTxt(
  _apiId: ApiId,
  _extensions: readonly HostedExtension[],
): Readonly<Record<string, string>> {
  throw new Error('NotImplemented: mdnsTxt');
}
