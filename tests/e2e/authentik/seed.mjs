/* global process, console, fetch, AbortSignal -- Node's */
// Seeds a fresh authentik over its API and captures what `IdpClient` will read (30-Auth-and-ACL §15.1).
// usage: AUTHENTIK_BOOTSTRAP_TOKEN=… node seed.mjs <output-dir>
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const base = process.env.AUTHENTIK_URL ?? 'http://127.0.0.1:9000';
const admin = process.env.AUTHENTIK_BOOTSTRAP_TOKEN;
const out = process.argv[2];
if (!admin || !out) throw new Error('need AUTHENTIK_BOOTSTRAP_TOKEN and an output directory');

async function call(path, { token = admin, body, method } = {}) {
  const res = await fetch(base + path, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(token && { authorization: `Bearer ${token}` }),
      ...(body !== undefined && { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path}: ${res.status} ${text.slice(0, 500)}`);
  return text === '' ? undefined : JSON.parse(text);
}
const api = (path, body) => call(`/api/v3${path}`, { body });

/** The server answers before the worker has applied the default blueprints. */
async function waitFor(what, probe, timeoutMs = 420_000) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      const value = await probe();
      if (value !== undefined) return value;
    } catch (error) {
      last = error;
    }
    await sleep(5000);
  }
  throw new Error(`timed out waiting for ${what}`, { cause: last });
}
const first = async (path) => (await api(path)).results[0];

const authorizationFlow = await waitFor('the authorization flow', () =>
  first('/flows/instances/?slug=default-provider-authorization-implicit-consent'),
);
const invalidationFlow = await waitFor('the invalidation flow', () =>
  first('/flows/instances/?slug=default-provider-invalidation-flow'),
);
const signingKey = await waitFor('the signing key', () =>
  first('/crypto/certificatekeypairs/?name=authentik+Self-signed+Certificate'),
);
const scopes = await waitFor('the scope mappings', async () => {
  const { results } = await api('/propertymappings/provider/scope/?page_size=100');
  const wanted = results.filter((m) => ['openid', 'profile'].includes(m.scope_name));
  return wanted.length >= 2 ? wanted : undefined;
});

// The site's one kapsle app (30 §7.1).
const provider = await api('/providers/oauth2/', {
  name: 'kapsle',
  authorization_flow: authorizationFlow.pk,
  invalidation_flow: invalidationFlow.pk,
  client_type: 'public',
  client_id: 'kapsle',
  grant_types: ['authorization_code', 'refresh_token'],
  redirect_uris: [{ matching_mode: 'strict', url: 'http://localhost/auth/callback' }],
  signing_key: signingKey.pk,
  property_mappings: scopes.map((m) => m.pk),
});
await api('/core/applications/', { name: 'kapsle', slug: 'kapsle', provider: provider.pk });

// The world. The PIN is made up; it is here to see who can read it (30 §4.3).
const anna = await api('/core/users/', {
  username: 'anna',
  name: 'Anna',
  is_active: true,
  attributes: { kapsle: { pin: '000000' } },
});
await api('/core/users/', { username: 'bob', name: 'Bob', is_active: false });

const grants = (privilege, scope) => ({ kapsle: { v: 1, grants: [{ privilege, scope }] } });
const resident = await api('/core/groups/', {
  name: 'resident',
  attributes: grants('operate', 'zone:common'),
});
await api('/core/groups/', {
  name: 'tenant:flat3',
  parents: [resident.pk],
  users: [anna.pk],
  attributes: grants('manage', 'zone:flat3'),
});
// Malformed: not one of the four privileges.
await api('/core/groups/', { name: 'broken', attributes: grants('everything', 'zone:flat3') });

// The node's limited account: it may view users and groups, nothing else.
const node = await api('/core/users/', {
  username: 'kapsle-node',
  name: 'kapsle node',
  type: 'service_account',
});
const role = await api('/rbac/roles/', { name: 'kapsle-node' });
await api(`/rbac/permissions/assigned_by_roles/${role.pk}/assign/`, {
  permissions: ['authentik_core.view_user', 'authentik_core.view_group'],
});
await api(`/rbac/roles/${role.pk}/add_user/`, { pk: node.pk });
await api('/core/tokens/', {
  identifier: 'kapsle-node',
  intent: 'api',
  user: node.pk,
  expiring: false,
});
const { key: apiToken } = await api('/core/tokens/kapsle-node/view_key/');

// SPIKE #264: can a permission check keep the PIN from the node account?
const settings = await api('/admin/settings/');
await call('/api/v3/admin/settings/', {
  method: 'PATCH',
  body: { flags: { ...settings.flags, rbac_custom_permissions: true } },
});
const endpoints = await api('/rbac/endpoints/');
console.log(`::notice::endpoints ${JSON.stringify(JSON.stringify(endpoints).match(/[^"]*core\/(users|groups):[a-z_]+/g))}`);
const names = JSON.stringify(endpoints).match(/[^"]*core\/(users|groups):(list|retrieve|update|partial_update)(?=")/g);
await api('/rbac/custom_permissions/', {
  codename: 'custom_kapsle_read_pin',
  name: 'Can read the kapsle PIN',
  model: 'authentik_core.user',
});
const groupNames = names.filter((n) => n.includes('core/groups:'));
const userNames = names.filter((n) => n.includes('core/users:'));
const check = (name, eps, path) =>
  api('/rbac/permission_checks/', {
    name,
    endpoints: [...new Set(eps)],
    expression: [
      'def hidden_fields(request, obj):',
      '    if request.user.has_perm("authentik_core.custom_kapsle_read_pin"):',
      '        return set()',
      `    return {"${path}"}`,
    ].join('\n'),
  });
await check('kapsle-pin-users', userNames, 'attributes.kapsle.pin');
await check('kapsle-pin-groups', groupNames, 'users_obj.attributes.kapsle.pin');
await sleep(5000);

const probe = async (label, path) => {
  try {
    const text = JSON.stringify(await call(path, { token: apiToken }));
    console.log(`::notice::${label}: pin ${text.includes('000000') ? 'VISIBLE' : 'hidden'}`);
  } catch (error) {
    console.log(`::notice::${label}: ${error.message.slice(0, 200)}`);
  }
};
const flat = (await api('/core/groups/?name=tenant%3Aflat3')).results[0];
await probe('users list', '/api/v3/core/users/?page_size=100');
await probe('user retrieve', `/api/v3/core/users/${anna.pk}/`);
await probe('groups list', '/api/v3/core/groups/?page_size=100');
await probe('group retrieve', `/api/v3/core/groups/${flat.pk}/`);
// A hidden value must not be findable by filtering either: the count tells.
for (const [label, pin] of [['right', '000000'], ['wrong', '999999']]) {
  const q = encodeURIComponent(JSON.stringify({ kapsle: { pin } }));
  const r = await call(`/api/v3/core/users/?attributes=${q}`, { token: apiToken });
  console.log(`::notice::filter by ${label} pin: ${r.results.length} user(s)`);
}

// SPIKE diagnostics: do checks run at all, and which path form do they honour?
console.log(`::notice::flags ${JSON.stringify((await api('/admin/settings/')).flags)}`);
const checks = (await api('/rbac/permission_checks/')).results;
console.log(`::notice::checks ${JSON.stringify(checks.map((c) => [c.name, c.endpoints]))}`);
const userCheck = checks.find((c) => c.name === 'kapsle-pin-users');
for (const paths of ['"name"', '"attributes"', '"attributes.kapsle"', '"attributes.kapsle.pin"']) {
  await call(`/api/v3/rbac/permission_checks/${userCheck.pk ?? userCheck.check_uuid}/`, {
    method: 'PATCH',
    body: { expression: `def hidden_fields(request, obj):\n    return {${paths}}` },
  });
  await sleep(5000);
  const u = await call(`/api/v3/core/users/${anna.pk}/`, { token: apiToken });
  console.log(`::notice::hide ${paths}: name=${JSON.stringify(u.name)} attributes=${JSON.stringify(u.attributes)}`);
}
await call(`/api/v3/rbac/permission_checks/${userCheck.pk ?? userCheck.check_uuid}/`, {
  method: 'PATCH',
  body: { expression: 'def has_permission(request):\n    return False' },
});
await sleep(5000);
await probe('user retrieve with has_permission False', `/api/v3/core/users/${anna.pk}/`);

// Capture, with only what a node has.
const discovery = await waitFor('discovery', () =>
  call('/application/o/kapsle/.well-known/openid-configuration', { token: null }),
);
const captured = {
  discovery,
  jwks: await call('/application/o/kapsle/jwks/', { token: null }),
  users: await call('/api/v3/core/users/?page_size=100', { token: apiToken }),
  groups: await call('/api/v3/core/groups/?page_size=100', { token: apiToken }),
};
await mkdir(out, { recursive: true });
for (const [name, body] of Object.entries(captured)) {
  await writeFile(join(out, `${name}.json`), `${JSON.stringify(body, null, 2)}\n`);
}

const seen = captured.users.results.map((u) => u.username);
for (const name of ['anna', 'bob']) {
  if (!seen.includes(name)) throw new Error(`the node account does not see ${name}`);
}
if (captured.groups.results.length < 3) throw new Error('the node account does not see the groups');
if (captured.users.results.find((u) => u.username === 'anna')?.attributes?.kapsle?.pin) {
  console.log('::warning::the node account can read kapsle.pin, against 30-Auth-and-ACL §4.3');
}
