import { createKit, type Issue, type NestedPlugin, type Value } from '@kapsle/module-sdk';
import { ws, wsExtensionKind, type WsExtensionDescriptor, type WsKit } from '@kapsle/ws-kit';
import { describe, expect, it } from 'vitest';

import { l10nPlugin, publicPlugin, wsPlugin } from './index.js';

const PUBLIC_URL = 'https://byt3.t86.cz:8401';

const extensionKit = () => createKit('ws-extension', { definition: wsExtensionKind });

type Role = Pick<WsExtensionDescriptor<unknown>, 'role' | 'needsPublicUrl'>;

/** A fixture extension, with only what the rules may look at set by the test. */
function fixture(role: Role = {}): WsExtensionDescriptor<unknown> {
  const { Values } = extensionKit();
  return {
    meta: { label: { en: 'Fixture' } },
    config: Values.struct({}),
    ...role,
    create: () => ({}),
  };
}

/** Each extension a list of the tests may name. */
const extensions = {
  public: () => publicPlugin(extensionKit()),
  l10n: () => l10nPlugin(extensionKit()),
  /** Stands in for the one of 30. */
  auth: () => fixture({ role: 'auth', needsPublicUrl: true }),
  'acme.ldap': () => fixture({ role: 'auth' }),
  'acme.plain': () => fixture(),
};
type Use = keyof typeof extensions;

/** What the rules of the api say about `body`, as `main` asks for it (04 §8). */
async function check(
  body: Readonly<Record<string, Value>>,
  nested: readonly NestedPlugin[],
): Promise<readonly Issue[]> {
  const api = await wsPlugin(createKit<WsKit>('api', { hostKits: { driver: {}, api: { ws } } }));
  if (api.rules === undefined) throw new Error('the api `ws` has no rules');
  return api.rules(api.config.codec.decode(body), nested);
}

/** The issues of a ws api with these extensions, in this order. */
async function issuesOf(
  uses: readonly Use[],
  rest: Readonly<Record<string, Value>> = {},
): Promise<readonly Issue[]> {
  const nested = await Promise.all(
    uses.map(async (use, i) => ({
      path: ['extensions', i],
      use,
      plugin: await extensions[use](),
    })),
  );
  return check({ extensions: uses.map((use) => ({ use, config: {} })), ...rest }, nested);
}

const causes = (issues: readonly Issue[]) => issues.map(({ path, code }) => ({ path, code }));

const AT_EXTENSIONS = { path: ['extensions'], code: 'rule' };
const AT_PUBLIC_URL = { path: ['publicUrl'], code: 'rule' };

describe('the rules of a ws api', () => {
  it.each<[string, readonly Use[]]>([
    ['only `l10n`', ['l10n']],
    ['only a fixture without the role', ['acme.plain']],
    ['two without the role', ['acme.plain', 'l10n']],
  ])('[33 §7.1] no extension decides who may connect, %s: an issue', async (_name, uses) => {
    expect(causes(await issuesOf(uses))).toEqual([AT_EXTENSIONS]);
  });

  it('[33 §10] an empty list is an issue', async () => {
    expect(causes(await issuesOf([]))).toEqual([AT_EXTENSIONS]);
  });

  it('[33 §10] a config without `extensions` is an issue', async () => {
    expect(causes(await check({}, []))).toEqual([AT_EXTENSIONS]);
  });

  it.each<[readonly Use[]]>([[['public', 'acme.ldap']], [['acme.ldap', 'l10n', 'public']]])(
    '[33 §7.1] two extensions with the role are an issue: %j',
    async (uses) => {
      expect(causes(await issuesOf(uses))).toEqual([AT_EXTENSIONS]);
    },
  );

  it('[33 §7.1] `public` alone has no issue, with and without `publicUrl`', async () => {
    expect(await issuesOf(['public'])).toEqual([]);
    expect(await issuesOf(['public'], { publicUrl: PUBLIC_URL })).toEqual([]);
  });

  it('[33 §7.1] `auth` alone, with the `publicUrl` it needs, has no issue', async () => {
    expect(await issuesOf(['auth'], { publicUrl: PUBLIC_URL })).toEqual([]);
  });

  it('[33 §7.1] an extension of a plugin takes the place of `auth` by its role', async () => {
    expect(await issuesOf(['acme.ldap'])).toEqual([]);
  });

  it.each<[readonly Use[]]>([
    [['public', 'l10n', 'acme.plain']],
    [['l10n', 'public', 'acme.plain']],
    [['l10n', 'acme.plain', 'public']],
  ])('[33 §7.1] the one with the role may be anywhere in the list: %j', async (uses) => {
    expect(await issuesOf(uses)).toEqual([]);
  });

  it('[33 §7.1] `needsPublicUrl` without `publicUrl` is an issue at `publicUrl` only', async () => {
    expect(causes(await issuesOf(['auth']))).toEqual([AT_PUBLIC_URL]);
  });
});
