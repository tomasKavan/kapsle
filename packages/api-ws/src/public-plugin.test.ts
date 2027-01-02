import { readFileSync } from 'node:fs';

import { checkValue, createKit, type Value } from '@kapsle/module-sdk';
import { wsExtensionKind } from '@kapsle/ws-kit';
import { describe, expect, it } from 'vitest';

import * as apiWs from './index.js';
import { context } from './testing/l10n-fixtures.js';

const manifest: unknown = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

const kit = () => createKit('ws-extension', { definition: wsExtensionKind });

describe('the `public` extension', () => {
  it('[33 §7.1] api-ws contributes the `ws-extension` `public`, and its export passes the guard', async () => {
    expect(manifest).toHaveProperty(
      'kapsle.contributes',
      expect.arrayContaining([
        expect.objectContaining({ kind: 'ws-extension', id: 'public', export: 'publicPlugin' }),
      ]),
    );

    const descriptor = await apiWs.publicPlugin(kit());

    expect(wsExtensionKind.guard(descriptor, 'public')).toBe(descriptor);
  });

  it('[33 §7.1] it has the role `auth` and needs no `publicUrl`', async () => {
    const descriptor = await apiWs.publicPlugin(kit());

    expect(descriptor.role).toBe('auth');
    expect(descriptor.needsPublicUrl).toBeUndefined();
  });

  it('[33 §7.1] it has no config: `{}` passes, a key in it is an issue', async () => {
    const { config } = await apiWs.publicPlugin(kit());
    // as `main` checks a config (06 §5.1)
    const check = (body: Value) => checkValue(config.schema, body, { limits: 'binding' });

    expect(check({})).toEqual([]);
    expect(check({ idp: 'auth' })).toMatchObject([{ path: ['idp'], code: 'unknown-field' }]);
  });

  it('[33 §7.1] it has no hooks', async () => {
    const descriptor = await apiWs.publicPlugin(kit());

    expect(descriptor.create(context().ctx, {})).toEqual({});
  });
});

describe('the `l10n` extension', () => {
  it('[33 §7.1] it has no role: it does not decide who the caller is', async () => {
    const descriptor = await apiWs.l10nPlugin(kit());

    expect(descriptor.role).toBeUndefined();
  });
});
