import { satisfies } from 'semver';

import { NpmError } from '../npm-error.js';
import type { FakeNpmPackage } from './fake-npm-package.js';
import { toFakePackage, type FakePackage } from './fake-package.js';

/** What `resolveFakeTree` chooses from. */
export interface FakeTreeInput {
  /** The direct dependencies: name → what `package.json` saves. */
  readonly direct: Readonly<Record<string, string>>;
  /** The package to install; it is one of `direct`. */
  readonly target?: FakePackage;
  readonly installed: ReadonlyMap<string, FakePackage>;
  /** The highest version first. */
  readonly published: readonly FakeNpmPackage[];
}

/** What is asked of one package. */
interface Need {
  readonly ranges: readonly string[];
  /** False while only `optionalDependencies` name it. */
  readonly required: boolean;
}

/** `undefined`: no version fits. */
type Choice = ReadonlyMap<string, FakePackage | undefined>;

/**
 * The packages a generation holds: `direct` and everything they need, each once, in a version that
 * fits every range (04 §11). Throws `npm-failed` when there is none.
 */
export function resolveFakeTree(input: FakeTreeInput): readonly FakePackage[] {
  const seen = new Set<string>();
  let choice: Choice = new Map();
  let key = keyOf(choice);
  // A choice changes what is needed, so choose again until nothing changes.
  for (;;) {
    const needs = needsOf(input, choice);
    choice = new Map([...needs].map(([name, { ranges }]) => [name, pick(input, name, ranges)]));
    const nextKey = keyOf(choice);
    if (nextKey === key) return settle(needs, choice);
    // It goes in circles.
    if (seen.has(nextKey)) throw new NpmError('npm-failed', 'could not resolve the dependencies');
    seen.add(nextKey);
    key = nextKey;
  }
}

/** Everything reachable from the direct dependencies, through the packages chosen so far. */
function needsOf({ direct, target }: FakeTreeInput, choice: Choice): ReadonlyMap<string, Need> {
  const needs = new Map<string, Need>();
  const add = (name: string, required: boolean, ranges: readonly string[]): void => {
    const known = needs.get(name);
    needs.set(name, {
      ranges: [...(known?.ranges ?? []), ...ranges],
      required: required || known?.required === true,
    });
  };
  for (const [name, saved] of Object.entries(direct)) {
    add(name, true, name === target?.name || isFile(saved) ? [] : [saved]);
  }
  // The loop also visits the names added while it runs.
  for (const name of needs.keys()) {
    const { dependencies, peerDependencies, optionalDependencies = {} } = choice.get(name) ?? {};
    for (const [needed, range] of Object.entries({ ...peerDependencies, ...dependencies })) {
      // For npm, a name in both lists is optional.
      if (!Object.hasOwn(optionalDependencies, needed)) add(needed, true, [range]);
    }
    for (const [needed, range] of Object.entries(optionalDependencies)) add(needed, false, [range]);
  }
  return needs;
}

function pick(
  { direct, target, installed, published }: FakeTreeInput,
  name: string,
  ranges: readonly string[],
): FakePackage | undefined {
  const fits = ({ version }: { readonly version: string }): boolean =>
    ranges.every((range) => satisfies(version, range));
  const isTarget = name === target?.name;
  const present = isTarget ? target : installed.get(name);
  if (present !== undefined && fits(present)) return present;
  // Another version of these two would not be what was asked for.
  if (isTarget || isFile(direct[name] ?? '')) return undefined;
  const found = published.find((pkg) => pkg.name === name && fits(pkg));
  return found === undefined ? undefined : toFakePackage(found);
}

function settle(needs: ReadonlyMap<string, Need>, choice: Choice): readonly FakePackage[] {
  return [...needs].flatMap(([name, { ranges, required }]) => {
    const pkg = choice.get(name);
    if (pkg !== undefined) return [pkg];
    if (!required) return [];
    throw new NpmError('npm-failed', `no version of ${name} fits ${ranges.join(' and ')}`);
  });
}

const isFile = (saved: string): boolean => saved.startsWith('file:');

const keyOf = (choice: Choice): string =>
  [...choice]
    .map(([name, pkg]) => `${name}@${pkg?.version ?? ''}`)
    .sort()
    .join(' ');
