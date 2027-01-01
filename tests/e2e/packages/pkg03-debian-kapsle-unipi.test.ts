/**
 * The Debian package `kapsle-unipi`: what `npm run pack:debian` writes, and its install beside
 * `kapsle` in a Debian container (basics/01 §3.3.2, 14 §4, basics/03 §1.2.9). The containers have no
 * systemd and no `os-configurator`: a stand-in for `systemctl` shows what the package scripts do to
 * the units. A controller is the work of `rig01` and `rig08`.
 */
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, test, vi } from 'vitest';
import { parse } from 'yaml';

import {
  buildImage,
  Container,
  container,
  differences,
  directives,
  DIST,
  docker,
  filesBelow,
  isObject,
  npmCalls,
  ownerAndMode,
  packageScripts,
  readJson,
  relations,
  REPO,
  setUp,
  START,
  startDaemon,
  WITH_NODESOURCE,
} from '../harness/debian.js';
import { sh, type Ended } from '../harness/shell.js';

/** Where the npm package is (basics/01 §3.3.2). */
const SYSTEM_ROOT = '/usr/lib/kapsle/plugins/node_modules';
const INSTALLED = `${SYSTEM_ROOT}/@kapsle/unipi`;
const CONFIG = '/etc/kapsle/config.yaml';
const OWSERVER_CONF = '/etc/kapsle/owserver.conf';
const DROP_INS = [
  '/usr/lib/systemd/system/owserver.service.d/kapsle.conf',
  '/usr/lib/systemd/system/owserver.socket.d/kapsle.conf',
] as const;
const RUN_D = '/opt/unipi/os-configurator/run.d';
const RUN_D_DEBIAN_12 = '/usr/lib/unipi/run.d';
const HOOK = '61-kapsle-autogen.sh';

// Builds, installs and process starts take real time.
const BUILD = 600_000;
const INSTALL = { timeout: 300_000 };
const RUN = { timeout: 120_000 };

const TARGET = inject('packagesTarget');
const DEBIAN = TARGET.startsWith('debian-');
/** `debian:12` or `debian:13`. */
const DEBIAN_IMAGE = TARGET.replace('-', ':');

/**
 * Stands in for `systemctl`. A unit runs when `/tmp/units/active/<unit>` exists. `/tmp/units/calls`
 * holds the calls; `/tmp/units/events` holds what they did: `reload` with the number of our drop-ins
 * systemd would read, `stop` and `start` of a unit. In one call with both units the service stops
 * first and starts last, as systemd orders them; a socket does not start while its service runs.
 */
const SYSTEMCTL = `#!/bin/sh
cd /tmp/units
echo "$*" >>calls
verb= units= quiet= value= skip=
for arg; do
  if [ -n "$skip" ]; then skip=; continue; fi
  case "$arg" in
    -p | --property) skip=yes ;;
    -q | --quiet) quiet=yes ;;
    --value) value=yes ;;
    -*) ;;
    *)
      if [ -z "$verb" ]; then verb=$arg; continue; fi
      case "$arg" in *.*) ;; *) arg=$arg.service ;; esac
      units="$units $arg"
      ;;
  esac
done
sorted() { printf '%s\\n' $units | sort "$@"; }
stop() {
  for unit in $(sorted); do
    if [ -e "active/$unit" ]; then rm "active/$unit"; echo "stop $unit" >>events; fi
  done
}
start() {
  for unit in $(sorted -r); do
    if [ -e "active/$unit" ]; then continue; fi
    if [ "$unit" = owserver.socket ] && [ -e active/owserver.service ]; then
      echo "refused $unit" >>events
      echo "Socket service owserver.service already active, refusing." >&2
      exit 1
    fi
    touch "active/$unit"
    echo "start $unit" >>events
  done
}
case "$verb" in
  daemon-reload)
    found=0
    for file in ${DROP_INS.join(' ')}; do
      if [ -e "$file" ]; then found=$((found + 1)); fi
    done
    echo "reload, drop-ins: $found" >>events
    ;;
  stop) stop ;;
  start) start ;;
  restart | reload-or-restart) stop; start ;;
  try-restart | condrestart | try-reload-or-restart)
    running=
    for unit in $units; do
      if [ -e "active/$unit" ]; then running="$running $unit"; fi
    done
    units=$running
    if [ -n "$units" ]; then stop; start; fi
    ;;
  is-active)
    code=3
    for unit in $units; do
      state=inactive
      if [ -e "active/$unit" ]; then state=active; code=0; fi
      if [ -z "$quiet" ]; then echo "$state"; fi
    done
    exit $code
    ;;
  is-enabled) if [ -z "$quiet" ]; then echo enabled; fi ;;
  show)
    for unit in $units; do
      state=inactive
      if [ -e "active/$unit" ]; then state=active; fi
      if [ -n "$value" ]; then echo "$state"; else echo "ActiveState=$state"; fi
    done
    ;;
esac
exit 0
`;

/** Loads every contribution of the package; names what fails and the dependencies found elsewhere. */
const LOAD = `
  import { readFileSync } from 'node:fs';
  import { createRequire } from 'node:module';
  import { join } from 'node:path';
  import { pathToFileURL } from 'node:url';
  const [dir, root] = process.argv.slice(1);
  const { dependencies, kapsle } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const failed = [];
  for (const { id, path, export: name } of kapsle.contributes) {
    try {
      const module = await import(pathToFileURL(join(dir, path)).href);
      if (module[name] === undefined) failed.push(id + ': no export ' + name);
    } catch (error) {
      failed.push(id + ': ' + error.message);
    }
  }
  const { resolve } = createRequire(join(dir, 'package.json'));
  console.log(JSON.stringify({
    contributions: kapsle.contributes.length,
    failed,
    dependencies: Object.keys(dependencies),
    outside: Object.keys(dependencies).map((name) => resolve(name))
      .filter((file) => !file.startsWith(root + '/')),
  }));`;

/** The lines of a config file that say something. */
const settings = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));

describe.skipIf(!DEBIAN)('the Debian package `kapsle-unipi`', () => {
  let work = '';
  let version = '';
  let debianVersion = '';
  /** The two `.deb` files. */
  let kapsleDeb = '';
  let deb = '';
  /** The files of this package, and its control files. */
  let root = '';
  let control = '';

  beforeAll(async () => {
    work = await mkdtemp(path.join(tmpdir(), 'kp-'));
    version = String((await readJson(path.join(REPO, 'packages/unipi/package.json')))['version']);
    debianVersion = version.replace('-', '~');
    // files of an earlier run must not pass for those of this one
    await rm(DIST, { recursive: true, force: true });
    await sh('npm', ['run', 'pack:debian'], REPO);

    kapsleDeb = path.join(DIST, `kapsle_${debianVersion}_all.deb`);
    deb = path.join(DIST, `kapsle-unipi_${debianVersion}_all.deb`);
    root = path.join(work, 'root');
    control = path.join(work, 'control');
    await sh('dpkg-deb', ['--extract', deb, root], work);
    await sh('dpkg-deb', ['--control', deb, control], work);
  }, BUILD);

  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  });

  const field = async (name: string): Promise<string> =>
    (await sh('dpkg-deb', ['--field', deb, name], work)).trim();
  const packed = (file: string): Promise<string> => readFile(path.join(root, file), 'utf8');

  describe('the file', () => {
    /** The files of the npm package it is made from. */
    let unpacked = '';

    beforeAll(async () => {
      unpacked = path.join(work, 'tarball');
      await mkdir(unpacked);
      const tarball = path.join(DIST, `kapsle-unipi-${version}.tgz`);
      await sh('tar', ['-xzf', tarball, '-C', unpacked, '--strip-components=1'], work);
    });

    test('[basics/08 §3] it is `kapsle-unipi`, for all architectures, in the version of `@kapsle/unipi`', async () => {
      expect(await field('Package')).toBe('kapsle-unipi');
      expect(await field('Architecture')).toBe('all');
      expect(await field('Version')).toBe(debianVersion);
    });

    test('[basics/01 §3.3.2] the files of the npm package are in the system root, unchanged', async () => {
      const files = await filesBelow(unpacked);

      expect(files).toEqual(expect.arrayContaining(['package.json', `run.d/${HOOK}`]));
      expect(await differences(unpacked, path.join(root, INSTALLED))).toEqual([]);
    });

    test('[basics/08 §3] the `.tgz` and the `.deb` hold the text of the license', async () => {
      const license = await readFile(path.join(REPO, 'LICENSE.md'), 'utf8');
      const holders = async (dir: string): Promise<string[]> => {
        const found: string[] = [];
        for (const file of await filesBelow(dir)) {
          // ours, not the license of a dependency
          if (!/^(LICENSE|copyright)/.test(path.basename(file))) continue;
          if ((await readFile(path.join(dir, file), 'utf8')) === license) found.push(file);
        }
        return found;
      };

      expect(await holders(unpacked)).not.toEqual([]);
      expect(await holders(root)).not.toEqual([]);
    });

    test('[basics/01 §3.3.2] `Depends` on `kapsle` of the same release or newer', async () => {
      expect(relations(await field('Depends'))).toContain(`kapsle (>= ${debianVersion})`);
    });

    test('[basics/01 §3.3.2] `Recommends: unipi-os-configurator, owserver`', async () => {
      expect(relations(await field('Recommends'))).toEqual(
        expect.arrayContaining(['unipi-os-configurator', 'owserver']),
      );
    });

    test('[basics/01 §3.3] the scripts inside it do not call npm', async () => {
      expect(await packageScripts(control)).toEqual(expect.arrayContaining(['postinst', 'postrm']));
      expect(await npmCalls(control)).toEqual([]);
    });

    test('[basics/01 §3.3.2] `owserver.conf` has the two lines of the design', async () => {
      expect(settings(await packed(OWSERVER_CONF))).toEqual([
        'server: port = localhost:4304',
        'server: w1',
      ]);
    });

    test('[basics/01 §3.3.2] the drop-in of `owserver.service` replaces `ExecStart`', async () => {
      // the empty one clears that of the package `owserver`, so the order counts
      expect(directives(await packed(DROP_INS[0]))).toEqual([
        '[Service] ExecStart=',
        '[Service] ExecStart=/usr/bin/owserver -c /etc/kapsle/owserver.conf --foreground',
      ]);
    });

    test('[basics/01 §3.3.2] the drop-in of `owserver.socket` listens on localhost only', async () => {
      expect(directives(await packed(DROP_INS[1]))).toEqual([
        '[Socket] ListenStream=',
        '[Socket] ListenStream=127.0.0.1:4304',
      ]);
    });
  });

  describe('in a container', () => {
    let withNode = '';
    /** `withNode` after the install of both packages, as the admin does it. */
    let installed = '';
    let install: Ended = { code: undefined, stdout: '', stderr: '' };
    /** `withNode` with `kapsle` and `owserver`, before the install of `kapsle-unipi`. */
    let before = '';

    const inBox = (file: string): string => `/root/${path.basename(file)}`;

    const apt = (box: Container, ...args: readonly string[]): Promise<Ended> =>
      box.try(['apt-get', '--yes', ...args]);

    /** `apt-get` with these arguments; it has to succeed. */
    async function aptOk(box: Container, ...args: readonly string[]): Promise<void> {
      const { code, stdout, stderr } = await apt(box, ...args);
      expect(code, stdout + stderr).toBe(0);
    }

    const installUnipi = (box: Container, ...options: readonly string[]): Promise<void> =>
      aptOk(box, 'install', ...options, inBox(deb));
    const removeUnipi = (box: Container): Promise<void> => aptOk(box, 'remove', 'kapsle-unipi');

    /** Whether something is at `file`. */
    const exists = async (box: Container, file: string): Promise<boolean> =>
      (await box.try(['test', '-e', file])).code === 0;

    beforeAll(async () => {
      withNode = await buildImage(path.join(work, 'with-node'), [
        `FROM ${DEBIAN_IMAGE}`,
        ...WITH_NODESOURCE,
      ]);
      const both = await Container.start(withNode);
      try {
        await both.copy(kapsleDeb);
        await both.copy(deb);
        install = await apt(both, 'install', inBox(kapsleDeb), inBox(deb));
        installed = await both.commit();
      } finally {
        await both.remove();
      }
      const one = await Container.start(withNode);
      try {
        await one.copy(kapsleDeb);
        await one.copy(deb);
        await one.run('apt-get', '--yes', 'install', inBox(kapsleDeb), 'owserver');
        before = await one.commit();
      } finally {
        await one.remove();
      }
    }, BUILD);

    afterAll(async () => {
      for (const image of [installed, before]) {
        if (image !== '') await docker('rmi', '--force', image);
      }
    });

    test(
      '[basics/03 §1.2.9] both packages install with one command, with no systemd',
      RUN,
      async () => {
        expect(install.code, install.stdout + install.stderr).toBe(0);

        const box = await container(installed);
        // the exit code does not tell: dpkg also knows a package that another one only recommends
        const status = async (name: string): Promise<string> =>
          (await box.try(['dpkg-query', '--show', '--showformat', '${Status}', name])).stdout;
        for (const name of ['kapsle', 'kapsle-unipi']) {
          expect(await status(name), name).toBe('install ok installed');
        }
        // the conditions of this test, not of the packages
        expect(await exists(box, '/run/systemd/system')).toBe(false);
        expect(await status('unipi-os-configurator')).not.toBe('install ok installed');
      },
    );

    test('[basics/01 §3.3.2] they install without `owserver` too', INSTALL, async () => {
      const box = await container(withNode);
      await box.copy(kapsleDeb);
      await box.copy(deb);

      await aptOk(box, 'install', '--no-install-recommends', inBox(kapsleDeb), inBox(deb));

      expect(await exists(box, '/usr/bin/owserver')).toBe(false);
      expect(await exists(box, INSTALLED)).toBe(true);
    });

    test.each(DROP_INS)('[basics/01 §3.3.2] %s is in place', RUN, async (file) => {
      const box = await container(installed);

      expect(await ownerAndMode(box, file)).toBe('root:root 644');
    });

    test(
      '[basics/01 §3.5] the daemon may read `owserver.conf`, and `/etc/kapsle/` keeps its owner',
      RUN,
      async () => {
        const box = await container(installed);

        expect(await ownerAndMode(box, OWSERVER_CONF)).toBe('root:kapsle 640');
        expect(await ownerAndMode(box, '/etc/kapsle')).toBe('root:kapsle 750');
      },
    );

    test(
      '[basics/01 §3.3.2] `owserver.conf` is a conffile; a changed one survives a reinstall',
      INSTALL,
      async () => {
        const conffiles = (await readFile(path.join(control, 'conffiles'), 'utf8')).split('\n');
        expect(conffiles).toContain(OWSERVER_CONF);
        const box = await container(installed);
        await box.shell(`echo 'server: usb = all' >> ${OWSERVER_CONF}`);
        const changed = await box.run('cat', OWSERVER_CONF);

        await installUnipi(box, '--reinstall');

        expect(await box.run('cat', OWSERVER_CONF)).toBe(changed);
        expect(await ownerAndMode(box, OWSERVER_CONF)).toBe('root:kapsle 640');
      },
    );

    test(
      '[basics/01 §3.3.2] `/etc/owfs.conf` is not touched by the install or the removal',
      INSTALL,
      async () => {
        const box = await container(before);
        const owfsConf = (): Promise<string> =>
          box.shell('stat --format "%U:%G %a %Y" /etc/owfs.conf; sha256sum /etc/owfs.conf');
        const original = await owfsConf();

        await installUnipi(box);
        expect(await owfsConf()).toBe(original);

        await removeUnipi(box);
        expect(await owfsConf()).toBe(original);
      },
    );

    test(
      '[04 §9.1] every contribution loads, with dependencies from the system root only',
      RUN,
      async () => {
        const box = await container(installed);

        const args = ['node', '--input-type=module', '--eval', LOAD, INSTALLED, SYSTEM_ROOT];
        const { code, stdout, stderr } = await box.try(args, 'kapsle');

        expect(code, stderr).toBe(0);
        const { kapsle, dependencies } = await readJson(
          path.join(REPO, 'packages/unipi/package.json'),
        );
        const contributes = isObject(kapsle) ? kapsle['contributes'] : undefined;
        expect(JSON.parse(stdout)).toEqual({
          contributions: Array.isArray(contributes) ? contributes.length : 0,
          failed: [],
          dependencies: isObject(dependencies) ? Object.keys(dependencies) : [],
          outside: [],
        });
      },
    );

    test(
      '[basics/03 §1.2.9] with both installed `GET /` is the setup page, and `POST /setup` answers 201',
      RUN,
      async () => {
        const box = await container(installed);

        const page = await startDaemon(box, 'kapsle');
        // the page with the one form (03 §6.1)
        expect(page.body).toMatch(/<form[\s>]/);

        const answer = await setUp(box);
        expect(answer.status, answer.body).toBe(201);
      },
    );

    test(
      '[04 §9.1] the driver `onboard` is in the assembly: without the file of autogen it names the file',
      RUN,
      async () => {
        const box = await container(installed);
        const config = {
          main: { dynamicConfig: true, bootstrap: { enabled: 'auto' } },
          drivers: { PLC: { type: 'onboard', source: 'autogen' } },
        };
        await box.shell(`cat > ${CONFIG} <<'EOF'\n${JSON.stringify(config)}\nEOF`);

        await startDaemon(box, 'kapsle');

        // the driver itself says so (14 §3); an unknown type never gets that far
        await vi.waitFor(async () => {
          expect(await box.run('cat', '/tmp/output')).toContain('/etc/kapsle/autogen-onboard.yaml');
        }, START);
        expect(await box.run('cat', '/tmp/output')).not.toContain('There is no driver plugin');
      },
    );

    describe('the `run.d` script and the trigger', () => {
      /** A container with `kapsle` and `owserver`, and with a hook directory. */
      async function withHooks(directory: string): Promise<Container> {
        const box = await container(before);
        await box.run('mkdir', '--parents', directory);
        return box;
      }

      /** The id files of a controller, as `os-configurator` leaves them (14 §4). */
      const isA = (box: Container, platformId: string, model: string): Promise<string> =>
        box.shell(`
          mkdir -p /run/unipi-plc/unipi-id
          echo ${platformId} > /run/unipi-plc/unipi-id/platform_id
          echo ${model} > /run/unipi-plc/unipi-id/product_model`);

      test('[14 §4] without a hook directory no script is installed', RUN, async () => {
        const box = await container(installed);

        const found = await box.run('find', '/etc', '/opt', '/usr', '-name', HOOK);

        // the one inside the npm package
        expect(found).toBe(`${INSTALLED}/run.d/${HOOK}`);
      });

      test.each([RUN_D, RUN_D_DEBIAN_12])(
        '[14 §4] with %s the script is there, and root may run it',
        INSTALL,
        async (directory) => {
          const box = await withHooks(directory);

          await installUnipi(box);

          const script = `${directory}/${HOOK}`;
          expect(await ownerAndMode(box, script)).toBe('root:root 755');
          const source = path.join(REPO, 'packages/unipi/run.d', HOOK);
          expect(await box.run('cat', script)).toBe((await readFile(source, 'utf8')).trimEnd());
        },
      );

      // 14 §4 does not name the removal: a script left behind would start a program that is gone
      test('[basics/01 §3.3.2] after the removal the script is gone', INSTALL, async () => {
        const box = await withHooks(RUN_D);
        await installUnipi(box);
        expect(await exists(box, `${RUN_D}/${HOOK}`)).toBe(true);

        await removeUnipi(box);

        expect(await exists(box, `${RUN_D}/${HOOK}`)).toBe(false);
      });

      test(
        '[basics/01 §3.3.2] an install and a reinstall trigger `os-configurator-force`',
        INSTALL,
        async () => {
          const box = await container(before);
          // a package with the interest of `unipi-os-configurator`; its postinst notes the calls
          await box.shell(`
            mkdir -p /tmp/listener/DEBIAN
            cd /tmp/listener/DEBIAN
            printf '%s\\n' 'Package: listener' 'Version: 1' 'Architecture: all' \\
              'Maintainer: test <test@example.com>' 'Description: test' > control
            echo 'interest os-configurator-force' > triggers
            printf '%s\\n' '#!/bin/sh' 'echo "$@" >> /tmp/triggered' > postinst
            chmod 755 postinst
            dpkg-deb --build /tmp/listener /tmp/listener.deb
            dpkg --install /tmp/listener.deb`);
          const triggered = (): Promise<string> => box.run('cat', '/tmp/triggered');

          await box.run('truncate', '--size', '0', '/tmp/triggered');
          await installUnipi(box);
          expect(await triggered()).toBe('triggered os-configurator-force');

          await box.run('truncate', '--size', '0', '/tmp/triggered');
          await installUnipi(box, '--reinstall');
          expect(await triggered()).toBe('triggered os-configurator-force');
        },
      );

      test(
        '[14 §4] the script writes `autogen-onboard.yaml` of an M527 and restarts a running `kapsle`',
        INSTALL,
        async () => {
          const box = await withHooks(RUN_D);
          await installUnipi(box);
          await isA(box, '0407', 'M527');
          await standIn(box, []);

          const { code, stdout, stderr } = await box.try([`${RUN_D}/${HOOK}`]);

          expect(code, stdout + stderr).toBe(0);
          const file = '/etc/kapsle/autogen-onboard.yaml';
          expect(parse(await box.run('cat', file))).toMatchObject({
            generatedBy: 'run.d',
            devices: [
              { unit: 1, definition: 'modbus/unipi/brain-s107' },
              { unit: 2, definition: 'modbus/unipi/board-4di5ro4ai4ao' },
            ],
          });
          expect(await ownerAndMode(box, file)).toBe('root:kapsle 640');
          expect(await box.run('cat', '/tmp/units/calls')).toMatch(
            /^try-restart kapsle(\.service)?$/m,
          );
        },
      );

      test(
        '[14 §4] `autogen` by hand refuses an unsupported product and writes nothing',
        RUN,
        async () => {
          const box = await container(installed);
          await isA(box, '0203', 'M103');

          const { code, stdout, stderr } = await box.try(['node', `${INSTALLED}/dist/autogen.js`]);

          expect(code, stdout + stderr).toBeGreaterThan(0);
          // it is the refusal and no crash: it names the product
          expect(stderr).toContain('M103');
          const files = await box.run('ls', '/etc/kapsle');
          expect(files.split('\n').filter((name) => name.startsWith('autogen-'))).toEqual([]);
        },
      );
    });

    /** Puts the stand-in for `systemctl` in place; `running` are the units that run. */
    async function standIn(box: Container, running: readonly string[]): Promise<void> {
      await box.shell(`
        mkdir -p /tmp/units/active
        : > /tmp/units/calls
        : > /tmp/units/events
        cat > /usr/bin/systemctl <<'STAND-IN'\n${SYSTEMCTL}STAND-IN
        chmod 755 /usr/bin/systemctl
        # the package scripts of Debian look at these two before they call systemctl
        mkdir -p /run/systemd/system
        rm -f /usr/sbin/policy-rc.d`);
      for (const unit of running) await box.run('touch', `/tmp/units/active/${unit}`);
    }

    describe('the units of `owserver`', () => {
      const SERVICE = 'owserver.service';
      const SOCKET = 'owserver.socket';

      /** What happened to the units, in order. */
      const events = async (box: Container): Promise<string[]> =>
        (await box.run('cat', '/tmp/units/events')).split('\n');

      const CASES: [string, string[], string[]][] = [
        [
          'both running: the service stops, the socket restarts, the service starts',
          [SERVICE, SOCKET],
          [`stop ${SERVICE}`, `stop ${SOCKET}`, `start ${SOCKET}`, `start ${SERVICE}`],
        ],
        [
          'only the service running: only the service restarts',
          [SERVICE],
          [`stop ${SERVICE}`, `start ${SERVICE}`],
        ],
        [
          'only the socket running: only the socket restarts',
          [SOCKET],
          [`stop ${SOCKET}`, `start ${SOCKET}`],
        ],
        ['none running: nothing is started', [], []],
      ];

      test.each(CASES)(
        '[basics/01 §3.3.2] install, %s, after a reload',
        INSTALL,
        async (_title, running, expected) => {
          const box = await container(before);
          await standIn(box, running);

          await installUnipi(box);

          expect(await events(box)).toEqual(['reload, drop-ins: 2', ...expected]);
        },
      );

      test.each(CASES)(
        '[basics/01 §3.3.2] removal, %s, after a reload without the drop-ins',
        INSTALL,
        async (_title, running, expected) => {
          const box = await container(installed);
          await standIn(box, running);

          await removeUnipi(box);

          expect(await events(box)).toEqual(['reload, drop-ins: 0', ...expected]);
        },
      );
    });
  });
});
