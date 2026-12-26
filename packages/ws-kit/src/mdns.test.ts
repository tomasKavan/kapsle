import { apiId } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { mdnsTxt } from './mdns.js';

describe('mDNS TXT record', () => {
  it("[33 §8] holds apiId, v, path and every extension's mdnsTxt()", () => {
    const txt = mdnsTxt(apiId('ws'), [
      { id: 'auth', extension: { mdnsTxt: () => ({ nodeId: 'n-1', fp: 'ab12' }) } },
      { id: 'quiet', extension: {} },
      { id: 'more', extension: { mdnsTxt: () => ({ name: 'Byt 3' }) } },
    ]);

    expect(txt).toEqual({
      apiId: 'ws',
      v: '1',
      path: '/ws',
      nodeId: 'n-1',
      fp: 'ab12',
      name: 'Byt 3',
    });
  });

  it('[33 §8] without extensions holds apiId, v and path', () => {
    expect(mdnsTxt(apiId('panel'), [])).toEqual({ apiId: 'panel', v: '1', path: '/ws' });
  });
});
