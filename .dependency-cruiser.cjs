/**
 * The layering DAG, as workspace dependencies. One entry per designed package
 * (basics/01 §1.1, 01-System-architecture §11); the value is the complete set of
 * workspace packages it may import. Everything absent is forbidden, and every rule
 * below is generated from this table, so the DAG is stated once.
 *
 * Many packages are designed and not scaffolded yet. They are listed all the same,
 * so the day one is created it is already fenced in; the checks below skip what is
 * not on disk.
 *
 * Two readings worth knowing:
 *  - A plugin package (`unipi`, `home`, the `driver-*` of one device) imports the
 *    host for types only, through `kapsle` (04 §5.1a). In this table that is an
 *    edge to the workspace package that owns the type: `module-sdk` for the
 *    contracts, a kit owner (`driver-kit`, `modbus-kit`, `line-kit`, `ws-kit`) for
 *    its kit. `main` is never one of them.
 *  - `client` and `ui-sdk` run in browsers, so they sit at the bottom.
 */
const WORKSPACE_DEPS = {
  // Contracts and shared libraries.
  client: [],
  'module-sdk': ['client'], // re-exports the data half of 06 (06 §1)
  'hw-definitions': ['module-sdk'],
  'line-kit': ['module-sdk'],
  'driver-kit': ['module-sdk', 'client'], // `RemoteLink` (09 §3.12)
  'modbus-kit': ['module-sdk', 'driver-kit', 'hw-definitions', 'line-kit'], // 11, 12
  'ws-kit': ['module-sdk', 'driver-kit', 'client'], // introspection (29, 33 §5), wire types (33 §3)
  'ui-sdk': ['module-sdk', 'client'], // 34-02-03 §6.5

  // The core.
  'plugin-stage': ['module-sdk'], // 04 §9.3: builds and stages plugin generations
  main: [
    'module-sdk',
    'hw-definitions',
    'plugin-stage', // `kapsle plugins sync|rollback`
    'driver-kit', // this and the next three: `HostKits` (04 §5.1a)
    'modbus-kit',
    'line-kit',
    'ws-kit',
  ],
  'driver-main': ['module-sdk', 'driver-kit', 'plugin-stage'], // 03 §1: a driver like any other
  'api-bootstrap': ['module-sdk'], // plain HTTP, no ws-kit (03)

  // Built-in drivers and apis.
  'driver-kv-store': ['module-sdk', 'driver-kit'],
  'driver-system': ['module-sdk', 'driver-kit'],
  'driver-onewire': ['module-sdk', 'driver-kit', 'hw-definitions'],
  'driver-dali': ['module-sdk', 'driver-kit', 'line-kit', 'modbus-kit'], // modbus-kit optional (18 §1)
  'driver-modbus-io': ['module-sdk', 'driver-kit', 'modbus-kit', 'hw-definitions'],
  'driver-auth': ['module-sdk', 'driver-kit', 'ws-kit', 'client', 'ui-sdk'], // driver, ws extensions, Inspector plugins (30)
  'api-ws': ['module-sdk', 'ws-kit'], // with the `l10n` extension (32, 33)
  ui: ['module-sdk', 'ws-kit', 'client', 'ui-sdk'], // the `inspector` extension and the SPA (34)

  // Plugin packages.
  'driver-onboard': ['module-sdk', 'driver-kit', 'modbus-kit', 'hw-definitions'], // ships in @kapsle/unipi
  unipi: ['module-sdk', 'hw-definitions', 'modbus-kit'], // modbus-kit for types only (12 §8)
  home: ['module-sdk', 'driver-kit', 'ws-kit'], // driver-home, the Home API, the Matter bridge (19, 35, 37)
  'driver-almanac': ['module-sdk', 'driver-kit', 'home'],
  'driver-ism8i': ['module-sdk', 'driver-kit', 'home'],
  'driver-mimb19n': ['module-sdk', 'driver-kit', 'modbus-kit', 'home'],
  'driver-central-heating': ['module-sdk', 'driver-kit'],
  'driver-rainwater': ['module-sdk', 'driver-kit', 'home'],
  'driver-airgenio': ['module-sdk', 'driver-kit', 'modbus-kit', 'home'],

  // Testing and tooling.
  simulator: ['module-sdk'], // never `modbus-kit` or `hw-definitions` (design/simulator, RT-15)
  rig: [],
};

/**
 * Test-only edges: what a package's tests may import from another package's fakes
 * (`<pkg>/testing`, basics/03 §1.1.6) although the table above does not allow the
 * package itself. Fakes only, never the runtime. The manifest lists the package in
 * `devDependencies` (basics/02 §5.2), never in `dependencies`.
 *
 * Wherever the table lets a package import `P`, its tests may import `P/testing` with
 * no entry here. List an edge only when it would otherwise not exist.
 */
const TEST_DEPS = {
  'api-ws': ['driver-kit'], // FixtureDriver (32 §7)
};

/**
 * The instruments import no fake but their own: they share no code with what they measure
 * (design/simulator, RT-15).
 */
const INSTRUMENTS = ['simulator', 'rig'];

/**
 * A package's fakes: its `testing` subpath, in source or built (`src/testing/`).
 * Contract suites (`src/testing/contract`) sit there too; they are tests, so unlike
 * the fakes they may import vitest.
 */
const TESTING_PATH = '(^|/)(packages|node_modules/@kapsle)/[^/]+/(src|dist)/testing([/.]|$)';

/**
 * Plugin packages take the host for types only (04 §3), so their manifest lists the
 * edges above in `devDependencies`, never in `dependencies`.
 */
const PLUGIN_PACKAGES = [
  'driver-onboard',
  'unipi',
  'home',
  'driver-almanac',
  'driver-ism8i',
  'driver-mimb19n',
  'driver-central-heating',
  'driver-rainwater',
  'driver-airgenio',
];

/**
 * A driver's own code never imports `home`; only its `home/` subpath does, for the
 * `DeviceType`s its templates build on (19 §3, 21-11, 21-12).
 */
const HOME_TEMPLATE_DRIVERS = [
  'driver-almanac',
  'driver-ism8i',
  'driver-mimb19n',
  'driver-rainwater',
  'driver-airgenio',
];

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.dirname(require.resolve('./package.json'));

const PACKAGES = Object.keys(WORKSPACE_DEPS);
const ON_DISK = new Set(
  fs
    .readdirSync(path.join(ROOT, 'packages'), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name),
);

/**
 * Matches the source tree of the named packages *and* their node_modules aliases.
 * A workspace import resolves through the `@kapsle/*` symlink, and whether the
 * resolver reports the link or its target depends on options we would rather not
 * depend on, so both spellings are matched.
 */
function workspacePath(names) {
  return `(^|/)(packages|node_modules/@kapsle)/(${names.join('|')})(/|$)`;
}

/**
 * The table above says which edges may exist; each package.json says which edges npm
 * will install. They have to agree, and nothing else checks that they do: a
 * workspace import resolves as `aliased-workspace`, never as an undeclared npm
 * dependency, so an allowed-but-undeclared edge cruises clean here and breaks only
 * once the package is published. Cheapest place to catch it is at config load.
 *
 * Only packages on disk are checked, and only edges to packages on disk can be
 * required: a package that does not exist cannot be declared.
 */
function assertManifestsMatchTable() {
  const problems = [];

  for (const dir of ON_DISK) {
    if (!(dir in WORKSPACE_DEPS)) {
      problems.push(
        `packages/${dir} is not in WORKSPACE_DEPS: add it, with its edges, before it gets any code`,
      );
    }
  }

  for (const pkg of PACKAGES.filter((name) => ON_DISK.has(name))) {
    const manifest = require(`./packages/${pkg}/package.json`);
    const ours = (block) =>
      Object.keys(manifest[block] ?? {})
        .filter((name) => name.startsWith('@kapsle/'))
        .map((name) => name.slice('@kapsle/'.length));
    const isPlugin = PLUGIN_PACKAGES.includes(pkg);
    const block = isPlugin ? 'devDependencies' : 'dependencies';
    const declared = ours(block);

    if (isPlugin) {
      for (const dep of ours('dependencies')) {
        problems.push(
          `packages/${pkg}/package.json declares @kapsle/${dep} in dependencies; a plugin package takes it for types only, so devDependencies`,
        );
      }
    }

    const permitted = new Set(WORKSPACE_DEPS[pkg]);
    const testOnly = TEST_DEPS[pkg] ?? [];

    for (const dep of declared) {
      if (testOnly.includes(dep)) {
        problems.push(
          `packages/${pkg}/package.json declares @kapsle/${dep} in dependencies; the DAG allows it for tests only, so devDependencies`,
        );
      } else if (!permitted.has(dep)) {
        problems.push(
          `packages/${pkg}/package.json declares @kapsle/${dep}, which the DAG forbids`,
        );
      }
    }
    for (const dep of WORKSPACE_DEPS[pkg].filter((name) => ON_DISK.has(name))) {
      if (!declared.includes(dep)) {
        problems.push(
          `packages/${pkg}/package.json does not declare @kapsle/${dep} in ${block}, which the DAG allows`,
        );
      }
    }

    for (const dep of testOnly.filter((name) => ON_DISK.has(name))) {
      if (!ours('devDependencies').includes(dep)) {
        problems.push(
          `packages/${pkg}/package.json does not declare @kapsle/${dep} in devDependencies, which the DAG allows for tests`,
        );
      }
    }
  }

  if (problems.length > 0) {
    throw new Error(
      `The layering DAG and the package manifests disagree:\n  - ${problems.join('\n  - ')}\n` +
        'Change both, or neither. .dependency-cruiser.cjs is the DAG.',
    );
  }
}

assertManifestsMatchTable();

const layeringRules = PACKAGES.map((pkg) => {
  const allowed = new Set([pkg, ...WORKSPACE_DEPS[pkg], ...(TEST_DEPS[pkg] ?? [])]);
  const forbidden = PACKAGES.filter((other) => !allowed.has(other));
  const permitted =
    WORKSPACE_DEPS[pkg].length > 0 ? WORKSPACE_DEPS[pkg].join(', ') : 'nothing of ours';

  return {
    name: `layer-${pkg}`,
    comment: `${pkg} may import ${permitted}. Fix the design, not this rule: the layering DAG is stated once, in the table at the top of .dependency-cruiser.cjs, and adding an edge is a design change — argue it in the PR body.`,
    severity: 'error',
    from: { path: `^packages/${pkg}/` },
    to: { path: workspacePath(forbidden) },
  };
});

const testOnlyRules = Object.entries(TEST_DEPS).map(([pkg, deps]) => ({
  name: `test-only-${pkg}`,
  comment: `${pkg} imports ${deps.join(', ')} for their fakes only (\`<pkg>/testing\`), never their runtime (basics/03 §1.1.6).`,
  severity: 'error',
  from: { path: `^packages/${pkg}/` },
  to: { path: workspacePath(deps), pathNot: TESTING_PATH },
}));

const homeSubpathRules = HOME_TEMPLATE_DRIVERS.map((pkg) => ({
  name: `home-only-in-templates-${pkg}`,
  comment: `${pkg} may import home for its templates only: src/home/ is the subpath that ships them. The driver itself never depends on the home driver (19 §3).`,
  severity: 'error',
  from: { path: `^packages/${pkg}/src/`, pathNot: `^packages/${pkg}/src/home/` },
  to: { path: workspacePath(['home']) },
}));

module.exports = {
  forbidden: [
    ...layeringRules,
    ...testOnlyRules,
    ...homeSubpathRules,

    {
      name: 'testing-only-from-tests',
      comment:
        'A `testing` subpath is not published (basics/03 §1.1.6). Shipped code that imports a fake works on our machine and fails on the box. Only *.test.ts and *.test-d.ts files may, and the fakes of the same package.',
      severity: 'error',
      from: { path: '^packages/[^/]+/src/', pathNot: ['\\.test(-d)?\\.ts$', '/src/testing/'] },
      to: { path: TESTING_PATH },
    },

    {
      name: 'instruments-no-fakes',
      comment:
        'The simulator and the rig share no code with what they measure (design/simulator, RT-15). A fake is our belief about that code. Their own fakes are allowed.',
      severity: 'error',
      from: { path: `^packages/(${INSTRUMENTS.join('|')})/` },
      to: { path: TESTING_PATH, pathNot: '^packages/$1/src/testing/' },
    },

    {
      name: 'fakes-no-vitest',
      comment:
        'A fake imports no vitest (basics/03 §1.1.6), so it runs under any runner. Tests and contract suites (src/testing/contract) may.',
      severity: 'error',
      from: {
        path: '^packages/[^/]+/src/testing/',
        pathNot: ['/src/testing/contract([/.]|$)', '[.]test(-d)?[.]ts$'],
      },
      to: { path: '(^|/)node_modules/(vitest|@vitest)(/|$)' },
    },

    {
      name: 'no-circular',
      comment:
        'A cycle means the two files are one module that has not admitted it. Barrels are the usual cause, which is why eslint bans them outside package entrypoints.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },

    {
      name: 'rig-no-modbus-client',
      comment:
        'rig is sysfs only and never speaks Modbus. The instrument must not share code with what it measures — if the rig used our transport, a transport bug would corrupt the measurement that was meant to catch it.',
      severity: 'error',
      from: { path: '^packages/rig/' },
      to: { path: '[Mm]odbus' },
    },

    {
      name: 'not-to-unresolvable',
      comment:
        'An import nothing resolves is either a typo or a dependency nobody declared. Either way it is not a runtime problem we want to discover on the box.',
      severity: 'error',
      from: {},
      // `virtual:` is a module a Vite plugin makes (`hostPreset` of ui-sdk)
      to: { couldNotResolve: true, pathNot: '^virtual:' },
    },

    {
      name: 'not-to-undeclared-dependency',
      comment:
        'A third-party module resolved out of the flat node_modules that no package.json declares — a transitive dependency being used directly, which breaks the day the package that pulled it in drops it. Note this does not cover workspace imports: those resolve as `aliased-workspace`, never as `npm-no-pkg`, so the layering rules and the manifest check above are what cover them.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { dependencyTypes: ['npm-no-pkg', 'npm-unknown'] },
    },

    {
      name: 'not-to-dev-dep',
      comment:
        'Shipped code importing a devDependency works on our machine and fails on the box, where devDependencies are not installed. The `testing` subpath is not shipped (basics/03 §1.1.6), so it may. So may the browser code of `ui`: its build bundles what it imports.',
      severity: 'error',
      from: {
        path: '^packages/[^/]+/src/',
        pathNot: ['\\.test(-d)?\\.ts$', '/src/testing/', '^packages/ui/src/spa/'],
      },
      to: { dependencyTypes: ['npm-dev'] },
    },
  ],

  options: {
    // Type-only imports are layering violations too, and they are exactly the ones
    // tsc is most willing to accept.
    tsPreCompilationDeps: true,

    // Report the edge into a package, but do not crawl its contents: `dist/` is a
    // copy of `src/` and would double the graph, and third-party trees are not ours
    // to police.
    doNotFollow: { path: '(^|/)(node_modules|dist)/' },

    // Workspaces: a package may legitimately use a dependency declared in the root
    // package.json (vitest, typescript). Without this, every test file is an
    // undeclared import. Workspace cross-imports are still caught — the root
    // declares its packages as workspaces, not as dependencies.
    combinedDependencies: true,

    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.js', '.mjs', '.cjs', '.json'],
    },
  },
};
