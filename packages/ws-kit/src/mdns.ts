import type { ApiId } from '@kapsle/module-sdk';

import type { HostedExtension } from './hosted-extension.js';

/** The TXT record of an api: `apiId`, `v`, `path` and every extension's `mdnsTxt()` (33 §8). */
export function mdnsTxt(
  apiId: ApiId,
  extensions: readonly HostedExtension[],
): Readonly<Record<string, string>> {
  const txt: Record<string, string> = {};
  for (const { extension } of extensions) Object.assign(txt, extension.mdnsTxt?.());
  // Last, so no extension can replace ws-kit's own keys.
  return Object.assign(txt, { apiId, v: '1', path: '/ws' });
}
