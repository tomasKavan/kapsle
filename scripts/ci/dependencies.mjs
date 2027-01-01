// Gate `dependencies` (docs/dev/design/basics/07-CI.md §2). It looks only at what the PR adds:
//
//   node scripts/ci/dependencies.mjs <base-sha> <head-sha>      reads PR_BODY
//
//   1. every added package (direct or transitive) has a license from ALLOWED,
//      or is a checked version in EXCEPTIONS
//   2. `npm audit` reports no high or critical advisory for an added package
//   3. every dependency added to a package.json has a line in the PR body, section
//      "## Dependencies":   - <name> — <why> — <license> — last release <YYYY-MM>

import { execFileSync } from 'node:child_process';

export const ALLOWED = [
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'BlueOak-1.0.0',
  'Python-2.0',
  'MPL-2.0',
  'CC0-1.0',
];

/**
 * Packages whose npm metadata names no license: `name@version` → the license at their source.
 * Only this exact version passes; another one is checked by a person first.
 */
export const EXCEPTIONS = new Map([
  ['vaul-vue@0.4.1', 'MIT'], // https://github.com/unovue/vaul-vue/blob/main/LICENSE
]);

const DEP_KEYS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

/** SPDX expression: `A OR B` needs one allowed side, `A AND B` needs both. */
export function licenseAllowed(expression, allowed = ALLOWED) {
  if (typeof expression !== 'string' || expression.trim() === '') return false;
  return expression
    .replace(/[()]/g, ' ')
    .split(/\s+OR\s+/)
    .some((alt) => alt.split(/\s+AND\s+/).every((id) => allowed.includes(id.trim())));
}

/** Packages in `head` that `base` lacks, as `name@version` → license. Workspace links are skipped. */
export function addedPackages(baseLock, headLock) {
  const key = (path, v) => `${path.replace(/^.*node_modules\//, '')}@${v.version}`;
  const known = new Set(
    Object.entries(baseLock.packages ?? {})
      .filter(([p, v]) => p && !v.link)
      .map(([p, v]) => key(p, v)),
  );
  const added = new Map();
  for (const [p, v] of Object.entries(headLock.packages ?? {})) {
    if (!p || v.link || !p.includes('node_modules/')) continue;
    if (!known.has(key(p, v))) added.set(key(p, v), v.license ?? null);
  }
  return added;
}

/** Direct dependencies a package.json gained: name → version range. `@kapsle/*` is ours. */
export function addedDirect(basePkg, headPkg) {
  const out = new Map();
  for (const k of DEP_KEYS) {
    for (const [name, range] of Object.entries(headPkg[k] ?? {})) {
      if (name.startsWith('@kapsle/')) continue;
      if (!(basePkg?.[k] ?? {})[name]) out.set(name, range);
    }
  }
  return out;
}

export function checkLicenses(added) {
  return [...added]
    .filter(([id, license]) => !licenseAllowed(license ?? EXCEPTIONS.get(id)))
    .map(
      ([id, license]) => `${id} has license ${license ?? 'unknown'}, not in ${ALLOWED.join(', ')}`,
    );
}

/** License of the copy of `name` that the package.json at `pkgPath` gets, or null. */
export function lockedLicense(lock, pkgPath, name) {
  const dir = pkgPath.slice(0, -'package.json'.length);
  const entry =
    lock.packages?.[`${dir}node_modules/${name}`] ?? lock.packages?.[`node_modules/${name}`];
  return entry?.license ?? null;
}

/** @param auditJson parsed `npm audit --json` */
export function checkAudit(auditJson, added) {
  // A failed audit has `message` and `error` instead of a report.
  if (!auditJson.vulnerabilities) {
    return [`npm audit gave no report (${auditJson.message ?? 'unknown error'}): re-run the job`];
  }
  const names = new Set([...added.keys()].map((id) => id.slice(0, id.lastIndexOf('@'))));
  return Object.values(auditJson.vulnerabilities)
    .filter((v) => ['high', 'critical'].includes(v.severity) && names.has(v.name))
    .map((v) => `${v.name} has a ${v.severity} advisory (npm audit)`);
}

export function checkBody(body, direct, licenses) {
  const section = /^##\s+Dependencies\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(body)?.[1] ?? '';
  const lines = section.split('\n').filter((l) => /^\s*-\s/.test(l));
  const problems = [];
  for (const name of direct) {
    const line = lines.find((l) => l.replace(/^\s*-\s*/, '').startsWith(name));
    if (!line) {
      problems.push(`PR body: no line for ${name} in "## Dependencies"`);
      continue;
    }
    const parts = line
      .replace(/^\s*-\s*/, '')
      .split(' — ')
      .map((s) => s.trim());
    const [, why, license, release] = parts;
    if (!why) problems.push(`PR body: ${name} has no reason (why)`);
    if (
      !license ||
      !licenses
        .get(name)
        ?.split(/[\s()]+/)
        .some((id) => license.includes(id))
    ) {
      problems.push(`PR body: ${name} must state its license (${licenses.get(name) ?? 'unknown'})`);
    }
    if (!release || !/\d{4}-\d{2}/.test(release)) {
      problems.push(`PR body: ${name} must state its last release as YYYY-MM`);
    }
  }
  return problems;
}

function show(base, path) {
  try {
    return JSON.parse(execFileSync('git', ['show', `${base}:${path}`], { encoding: 'utf8' }));
  } catch {
    return null;
  }
}

function main() {
  const [base, head] = process.argv.slice(2);
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8' });
  const readHead = (path) => JSON.parse(git('show', `${head}:${path}`));
  const changed = git('diff', '--name-only', base, head).split('\n').filter(Boolean);
  const problems = [];

  const lockChanged = changed.includes('package-lock.json');
  const added = lockChanged
    ? addedPackages(show(base, 'package-lock.json') ?? {}, readHead('package-lock.json'))
    : new Map();
  problems.push(...checkLicenses(added));

  if (added.size > 0) {
    let audit;
    try {
      audit = JSON.parse(execFileSync('npm', ['audit', '--json'], { encoding: 'utf8' }));
    } catch (error) {
      // npm audit exits non-zero when it finds anything; the JSON is still on stdout.
      audit = JSON.parse(error.stdout || '{}');
    }
    problems.push(...checkAudit(audit, added));
  }

  // A direct dependency may be in the lockfile already, so its license is not in `added`.
  const direct = new Map();
  for (const f of changed.filter((f) => /(^|\/)package\.json$/.test(f))) {
    for (const name of addedDirect(show(base, f), readHead(f)).keys()) {
      direct.set(name, lockedLicense(readHead('package-lock.json'), f, name));
    }
  }
  const addedNames = new Set([...added.keys()].map((id) => id.slice(0, id.lastIndexOf('@'))));
  problems.push(...checkLicenses([...direct].filter(([name]) => !addedNames.has(name))));
  problems.push(...checkBody(process.env.PR_BODY ?? '', direct.keys(), direct));

  for (const p of problems) console.error(`::error title=dependencies::${p}`);
  process.exit(problems.length === 0 ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
