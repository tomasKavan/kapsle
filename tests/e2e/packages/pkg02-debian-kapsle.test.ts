/**
 * The Debian package `kapsle`: what `npm run pack:debian` writes, and an admin's install of it in a
 * plain Debian container with the NodeSource repository (basics/01 §3.3.1, §3.5, basics/03 §1.2.9).
 * There is no systemd in the containers; the unit itself is shown by `rig01`.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, inject, onTestFinished, test, vi } from 'vitest';
import { parse } from 'yaml';

import { BOOTSTRAP_PORT } from '../harness/bootstrap-port.js';
import { sh, tryRun, type Ended } from '../harness/shell.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const DIST = path.join(REPO, 'dist');
/** Where the npm package is (basics/01 §3.2). */
const INSTALLED = '/usr/lib/kapsle/lib/node_modules/kapsle';
const CONFIG = '/etc/kapsle/config.yaml';
const STATE = '/var/lib/kapsle';
const LOG = '/var/log/kapsle/kapsle.log';

// Builds, installs and process starts take real time.
const BUILD = 600_000;
const INSTALL = { timeout: 300_000 };
const RUN = { timeout: 120_000 };
const START = { timeout: 30_000, interval: 200 };

const TARGET = inject('packagesTarget');
const DEBIAN = TARGET.startsWith('debian-');
/** `debian:12` or `debian:13`. */
const DEBIAN_IMAGE = TARGET.replace('-', ':');

const isObject = (x: unknown): x is Readonly<Record<string, unknown>> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

async function readJson(file: string): Promise<Readonly<Record<string, unknown>>> {
  const json: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (!isObject(json)) throw new Error(`${file} holds no object`);
  return json;
}

/** Every file and link below `dir`, relative to it. */
async function filesBelow(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)));
}

/** The names in a field like `Depends`, with their versions. */
const relations = (field: string): string[] => field.split(',').map((one) => one.trim());

/** The directives of a unit file, as `[Section] Name=value`. */
function directives(text: string): string[] {
  const found: string[] = [];
  let section = '';
  for (const line of text.split('\n').map((raw) => raw.trim())) {
    if (/^\[.*\]$/.test(line)) section = line;
    else if (line !== '' && !/^[#;]/.test(line)) {
      const at = line.indexOf('=');
      found.push(`${section} ${line.slice(0, at).trim()}=${line.slice(at + 1).trim()}`);
    }
  }
  return found;
}

const docker = (...args: readonly string[]): Promise<string> => sh('docker', args, REPO);

/** A running container. */
class Container {
  readonly #id: string;
  private constructor(id: string) {
    this.#id = id;
  }

  static async start(image: string): Promise<Container> {
    const id = await docker('run', '--detach', '--init', image, 'sleep', 'infinity');
    return new Container(id.trim());
  }

  /** Runs a command in it, whatever its exit code. */
  try(command: readonly string[], user = 'root'): Promise<Ended> {
    const env = ['--env', 'LC_ALL=C', '--env', 'DEBIAN_FRONTEND=noninteractive'];
    return tryRun('docker', ['exec', '--user', user, ...env, this.#id, ...command], REPO);
  }

  /** Runs a command in it and returns its stdout, without the last line end. */
  async run(...command: readonly string[]): Promise<string> {
    const { code, stdout, stderr } = await this.try(command);
    if (code !== 0) throw new Error(`${command.join(' ')} failed\n${stdout}\n${stderr}`);
    return stdout.trimEnd();
  }

  /** Runs a shell script in it. */
  shell(script: string): Promise<string> {
    return this.run('sh', '-ec', script);
  }

  /** Copies a file of the host into `/root/`. */
  async copy(file: string): Promise<void> {
    await docker('cp', file, `${this.#id}:/root/`);
  }

  /** Starts a command that goes on; its output goes to `/tmp/output`. */
  async background(command: string, user: string): Promise<void> {
    const script = `exec ${command} >/tmp/output 2>&1`;
    await docker('exec', '--detach', '--user', user, this.#id, 'sh', '-c', script);
  }

  /** Keeps its file system as an image; returns the image. */
  async commit(): Promise<string> {
    return (await docker('commit', this.#id)).trim();
  }

  async remove(): Promise<void> {
    await docker('rm', '--force', '--volumes', this.#id);
  }
}

/** A container for one test. */
async function container(image: string): Promise<Container> {
  const started = await Container.start(image);
  onTestFinished(() => started.remove());
  return started;
}

/** Owner, group and mode, as `root:kapsle 640`. */
const ownerAndMode = (box: Container, file: string): Promise<string> =>
  box.run('stat', '--format', '%U:%G %a', file);

describe.skipIf(!DEBIAN)('the version of the Debian package', () => {
  test.each([
    ['0.1.0-next.1', '0.1.0~next.1'],
    ['0.1.0', '0.1.0'],
  ])('[basics/08 §3] %s is %s', async (version, debianVersion) => {
    const script = path.join(REPO, 'scripts/pack/debian.mjs');

    const printed = await sh(process.execPath, [script, '--debian-version', version], REPO);

    expect(printed.trim()).toBe(debianVersion);
  });
});

describe.skipIf(!DEBIAN)('the Debian package', () => {
  let work = '';
  let version = '';
  /** The `.deb`. */
  let deb = '';
  /** Its files, and its control files. */
  let root = '';
  let control = '';

  beforeAll(async () => {
    work = await mkdtemp(path.join(tmpdir(), 'kp-'));
    version = String((await readJson(path.join(REPO, 'packages/main/package.json')))['version']);
    // files of an earlier run must not pass for those of this one
    await rm(DIST, { recursive: true, force: true });
    await sh('npm', ['run', 'pack:debian'], REPO);

    deb = path.join(DIST, `kapsle_${version.replace('-', '~')}_all.deb`);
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

  /** The text of the one file with this name, wherever the package puts it. */
  async function shipped(name: string): Promise<string> {
    const found = (await filesBelow(root)).filter((file) => path.basename(file) === name);
    expect(found).toHaveLength(1);
    return readFile(path.join(root, String(found[0])), 'utf8');
  }

  describe('the file', () => {
    test('[basics/01 §3.3.1] one command builds it from a checkout', async () => {
      const built = (await readdir(DIST)).filter((name) => name.endsWith('.deb'));

      expect(built).toEqual([path.basename(deb)]);
    });

    test('[basics/08 §3] it is `kapsle`, for all architectures, in the version of the tarball', async () => {
      expect(await field('Package')).toBe('kapsle');
      expect(await field('Architecture')).toBe('all');
      expect(await field('Version')).toBe(version.replace('-', '~'));
    });

    test('[basics/01 §3.3.1] the files of the tarball are in it, unchanged', async () => {
      const unpacked = path.join(work, 'tarball');
      await mkdir(unpacked);
      const tarball = path.join(DIST, `kapsle-${version}.tgz`);
      await sh('tar', ['-xzf', tarball, '-C', unpacked, '--strip-components=1'], work);
      const files = await filesBelow(unpacked);
      const inside = new Set(await filesBelow(path.join(root, INSTALLED)));

      expect(files).toContain('package.json');
      expect(files.filter((file) => !inside.has(file))).toEqual([]);
      const changed: string[] = [];
      for (const file of files) {
        const before = await readFile(path.join(unpacked, file));
        if (!before.equals(await readFile(path.join(root, INSTALLED, file)))) changed.push(file);
      }
      expect(changed).toEqual([]);
    });

    test('[basics/01 §3.3] it holds the arm64 build of the serial port library', async () => {
      const files = (await filesBelow(path.join(root, INSTALLED))).filter(
        (file) => file.includes('@serialport/bindings-cpp/') && file.endsWith('.node'),
      );
      const arm64: string[] = [];
      for (const file of files) {
        const head = (await readFile(path.join(root, INSTALLED, file))).subarray(0, 20);
        // ELF, and `e_machine` is EM_AARCH64
        if (head.toString('latin1', 1, 4) === 'ELF' && head.readUInt16LE(18) === 183) {
          arm64.push(path.basename(file));
        }
      }

      // Debian has glibc
      expect(arm64.filter((name) => !name.includes('musl'))).not.toEqual([]);
    });

    test('[basics/08 §3] it holds the text of the license', async () => {
      const text = await readFile(path.join(root, INSTALLED, 'LICENSE.md'), 'utf8');

      expect(text).toBe(await readFile(path.join(REPO, 'LICENSE.md'), 'utf8'));
    });

    test.each([
      ['Depends', 'nodejs (>= 24)'],
      ['Recommends', 'kapsle-unipi'],
      ['Conflicts', 'evok'],
    ])('[basics/01 §3.3.1] `%s: %s`', async (name, value) => {
      expect(relations(await field(name))).toContain(value);
    });

    test('[basics/01 §3.3] the scripts inside it do not call npm', async () => {
      const scripts = (await readdir(control)).filter((name) =>
        ['config', 'preinst', 'postinst', 'prerm', 'postrm'].includes(name),
      );
      expect(scripts).toContain('postinst');

      const calls: string[] = [];
      for (const name of scripts) {
        const lines = (await readFile(path.join(control, name), 'utf8')).split('\n');
        for (const line of lines) {
          if (!/^\s*#/.test(line) && /\b(npm|npx)\b/.test(line)) calls.push(`${name}: ${line}`);
        }
      }
      expect(calls).toEqual([]);
    });

    test('[basics/01 §3.5] `kapsle.service` has every directive of the design', async () => {
      const found = directives(await shipped('kapsle.service'));

      const expected = [
        '[Unit] After=network-online.target',
        '[Unit] Wants=network-online.target',
        // systemd reads these two in [Unit] (systemd.unit(5)); the sketch lists them below [Service]
        '[Unit] StartLimitIntervalSec=300',
        '[Unit] StartLimitBurst=5',
        '[Service] Type=simple',
        '[Service] User=kapsle',
        '[Service] Group=kapsle',
        '[Service] SupplementaryGroups=dialout systemd-journal',
        '[Service] AmbientCapabilities=CAP_NET_BIND_SERVICE',
        '[Service] ExecStart=/usr/bin/kapsle run',
        '[Service] ExecReload=/bin/kill -HUP $MAINPID',
        '[Service] Restart=always',
        '[Service] RestartSec=5',
        '[Service] TimeoutStopSec=30',
        '[Service] MemoryHigh=70%',
        '[Service] MemoryMax=80%',
        '[Service] NoNewPrivileges=yes',
        '[Service] ProtectSystem=strict',
        '[Service] ReadWritePaths=/var/lib/kapsle',
        '[Service] LogsDirectory=kapsle',
        '[Service] RuntimeDirectory=kapsle',
        '[Service] RuntimeDirectoryMode=0750',
        '[Service] PrivateTmp=yes',
        '[Service] ProtectHome=yes',
      ];
      expect(expected.filter((directive) => !found.includes(directive))).toEqual([]);
    });

    test('[basics/01 §3.5] `kapsle.service` has no `PrivateDevices`', async () => {
      expect(await shipped('kapsle.service')).not.toMatch(/^\s*PrivateDevices\s*=/m);
    });

    test('[basics/01 §3.5] logrotate: weekly, four rotations, compressed, at most 20 MB', async () => {
      const text = await readFile(path.join(root, 'etc/logrotate.d/kapsle'), 'utf8');
      const lines = text.split('\n').map((line) => line.trim().replace(/\s+/g, ' '));

      expect(text).toContain('/var/log/kapsle/');
      expect(lines).toEqual(
        // `maxsize`, not `size`: `size` would switch `weekly` off
        expect.arrayContaining(['weekly', 'rotate 4', 'compress', 'maxsize 20M']),
      );
    });
  });

  describe('in a container', () => {
    /** Plain Debian, and Debian with the NodeSource repository. */
    let plain = '';
    let withNode = '';
    /** `withNode` after the install. */
    let installed = '';
    /** What `apt-get install` said and how it ended. */
    let install: Ended = { code: undefined, stdout: '', stderr: '' };

    const image = async (name: string, lines: readonly string[]): Promise<string> => {
      const dir = path.join(work, name);
      await mkdir(dir);
      await writeFile(path.join(dir, 'Dockerfile'), [`FROM ${DEBIAN_IMAGE}`, ...lines].join('\n'));
      return (await docker('build', '--quiet', dir)).trim();
    };

    /** `apt-get install` of the package, as the admin types it. */
    const aptInstall = (box: Container, ...options: readonly string[]): Promise<Ended> =>
      box.try(['apt-get', 'install', '--yes', ...options, `/root/${path.basename(deb)}`]);

    beforeAll(async () => {
      plain = await image('plain', ['RUN apt-get update']);
      withNode = await image('with-node', [
        'RUN apt-get update && apt-get install --yes --no-install-recommends ca-certificates',
        'ADD --chmod=644 https://deb.nodesource.com/gpgkey/nodesource.gpg.key /etc/apt/keyrings/nodesource.asc',
        'RUN echo "deb [signed-by=/etc/apt/keyrings/nodesource.asc] https://deb.nodesource.com/node_24.x nodistro main" > /etc/apt/sources.list.d/nodesource.list',
        'RUN apt-get update',
      ]);
      const box = await Container.start(withNode);
      try {
        await box.copy(deb);
        install = await aptInstall(box);
        installed = await box.commit();
      } finally {
        await box.remove();
      }
    }, BUILD);

    afterAll(async () => {
      if (installed !== '') await docker('rmi', '--force', installed);
    });

    test(
      '[basics/01 §3.3.1] without the NodeSource repository apt refuses and names the version it needs',
      INSTALL,
      async () => {
        const box = await container(plain);
        await box.copy(deb);

        const { code, stdout, stderr } = await aptInstall(box);

        expect(code, stdout + stderr).toBe(100);
        expect(stdout + stderr).toContain('kapsle : Depends: nodejs (>= 24)');
      },
    );

    // apt names a version it found only when that `nodejs` is installed
    test(
      '[basics/01 §3.3.1] with the `nodejs` of Debian installed apt refuses and names its version',
      INSTALL,
      async () => {
        const box = await container(plain);
        await box.copy(deb);
        await box.run('apt-get', 'install', '--yes', '--no-install-recommends', 'nodejs');
        const found = await box.run('dpkg-query', '--show', '--showformat', '${Version}', 'nodejs');

        const { code, stdout, stderr } = await aptInstall(box);

        expect(code, stdout + stderr).toBe(100);
        expect(stdout + stderr).toContain(`kapsle : Depends: nodejs (>= 24) but ${found} is`);
      },
    );

    test('[basics/03 §1.2.9] with the repository it installs, with no systemd', RUN, async () => {
      expect(install.code, install.stdout + install.stderr).toBe(0);

      const box = await container(installed);
      const status = await box.run('dpkg-query', '--show', '--showformat', '${Status}', 'kapsle');
      expect(status).toBe('install ok installed');
      // the condition of this test, not of the package
      expect((await box.try(['test', '-e', '/run/systemd/system'])).code).toBe(1);
    });

    test(
      '[basics/01 §3.3.1] `/usr/bin/kapsle` points to the `bin` of the npm package',
      RUN,
      async () => {
        const { bin } = await readJson(path.join(root, INSTALLED, 'package.json'));
        const target = isObject(bin) ? String(bin['kapsle']) : '';
        const box = await container(installed);

        expect(await box.run('realpath', '/usr/bin/kapsle')).toBe(path.join(INSTALLED, target));
        await box.run('test', '-x', '/usr/bin/kapsle');
      },
    );

    test.each(['/usr/lib/systemd/system/kapsle.service', '/etc/logrotate.d/kapsle'])(
      '[basics/01 §3.5] %s is in place',
      RUN,
      async (file) => {
        const box = await container(installed);

        // logrotate skips a file that others may write
        expect(await ownerAndMode(box, file)).toBe('root:root 644');
      },
    );

    test('[basics/01 §3.5] the system user `kapsle` and its group exist', RUN, async () => {
      const box = await container(installed);

      const uid = Number(await box.run('id', '--user', 'kapsle'));
      expect(uid).toBeGreaterThan(0);
      // Debian gives people ids from 1000 on
      expect(uid).toBeLessThan(1000);
      expect(await box.run('id', '--group', '--name', 'kapsle')).toBe('kapsle');
    });

    test(
      '[basics/01 §3.5] `/etc/kapsle/` belongs to root, and the group may read it',
      RUN,
      async () => {
        const box = await container(installed);

        expect(await ownerAndMode(box, '/etc/kapsle')).toBe('root:kapsle 750');
        expect(await ownerAndMode(box, CONFIG)).toBe('root:kapsle 640');
      },
    );

    test('[basics/01 §3.5] `/var/lib/kapsle/` belongs to `kapsle`', RUN, async () => {
      const box = await container(installed);

      expect(await ownerAndMode(box, STATE)).toBe('kapsle:kapsle 750');
    });

    test(
      '[basics/01 §3.3.1] `config.yaml` holds what a first start needs, nothing else',
      RUN,
      async () => {
        const box = await container(installed);

        expect(parse(await box.run('cat', CONFIG))).toEqual({
          main: { dynamicConfig: true, bootstrap: { enabled: 'auto' } },
        });
      },
    );

    test(
      '[basics/01 §3.3.1] `config.yaml` is a conffile; a changed one survives a reinstall',
      INSTALL,
      async () => {
        const conffiles = (await readFile(path.join(control, 'conffiles'), 'utf8')).split('\n');
        expect(conffiles).toContain(CONFIG);
        const box = await container(installed);
        await box.shell(`echo '# changed by the admin' >> ${CONFIG}`);
        const changed = await box.run('cat', CONFIG);

        const { code, stdout, stderr } = await aptInstall(box, '--reinstall');

        expect(code, stdout + stderr).toBe(0);
        expect(await box.run('cat', CONFIG)).toBe(changed);
      },
    );

    test('[basics/01 §3.5] a reinstall keeps the owners and modes', INSTALL, async () => {
      const box = await container(installed);

      const { code, stdout, stderr } = await aptInstall(box, '--reinstall');

      expect(code, stdout + stderr).toBe(0);
      expect(await ownerAndMode(box, '/etc/kapsle')).toBe('root:kapsle 750');
      expect(await ownerAndMode(box, CONFIG)).toBe('root:kapsle 640');
      expect(await ownerAndMode(box, STATE)).toBe('kapsle:kapsle 750');
    });

    test(
      '[basics/01 §3.5] a `/var/lib/kapsle` the admin gave to root stays root’s after a reinstall',
      INSTALL,
      async () => {
        const box = await container(installed);
        await box.shell(`touch ${STATE}/kept && chown -R root: ${STATE}`);

        const { code, stdout, stderr } = await aptInstall(box, '--reinstall');

        expect(code, stdout + stderr).toBe(0);
        expect(await ownerAndMode(box, STATE)).toBe('root:root 750');
        expect(await box.run('stat', '--format', '%U:%G', `${STATE}/kept`)).toBe('root:root');
      },
    );

    describe('`kapsle run`', () => {
      const FETCH = `
        const [url, init] = process.argv.slice(1);
        const response = await fetch(url, JSON.parse(init));
        console.log(JSON.stringify({ status: response.status, body: await response.text() }));`;
      /** Every process with its command line and its real, effective and saved user. */
      const PROCESSES = `
        const { readdirSync, readFileSync } = require('node:fs');
        const found = [];
        for (const pid of readdirSync('/proc').filter((name) => /^[0-9]+$/.test(name))) {
          if (Number(pid) === process.pid) continue;
          try {
            const command = readFileSync('/proc/' + pid + '/cmdline', 'utf8').split('\\0').join(' ').trim();
            const uids = /^Uid:\\s+(\\d+)\\s+(\\d+)\\s+(\\d+)/m.exec(readFileSync('/proc/' + pid + '/status', 'utf8'));
            found.push({ pid, command, uids: uids.slice(1) });
          } catch {} // it has ended
        }
        console.log(JSON.stringify(found));`;

      interface Answer {
        readonly status: unknown;
        readonly body: string;
      }

      /** Asks bootstrap from inside the container. */
      async function ask(box: Container, at: string, init: RequestInit = {}): Promise<Answer> {
        const url = `http://127.0.0.1:${String(BOOTSTRAP_PORT)}${at}`;
        const args = ['--input-type=module', '--eval', FETCH, url, JSON.stringify(init)];
        const answer: unknown = JSON.parse(await box.run('node', ...args));
        if (!isObject(answer)) throw new Error('no answer');
        return { status: answer['status'], body: String(answer['body']) };
      }

      /** What systemd does before the start: `RuntimeDirectory` and `LogsDirectory`. */
      const serviceDirectories = (box: Container): Promise<string> =>
        box.shell(`
          install -d -o kapsle -g kapsle -m 0750 /run/kapsle
          install -d -o kapsle -g kapsle -m 0755 /var/log/kapsle`);

      /** Starts the daemon and waits for the answer to `GET /`, which it returns. */
      async function start(box: Container, user: string): Promise<Answer> {
        await serviceDirectories(box);
        await box.background('kapsle run', user);
        try {
          return await vi.waitFor(async () => {
            const answer = await ask(box, '/');
            expect(answer.status).toBe(200);
            return answer;
          }, START);
        } catch (error) {
          const output = await box.run('cat', '/tmp/output');
          throw new Error(`the daemon does not answer\n${output}`, { cause: error });
        }
      }

      /** The processes of `kapsle run`. */
      async function daemons(box: Container): Promise<{ pid: string; uids: unknown }[]> {
        const all: unknown = JSON.parse(await box.run('node', '--eval', PROCESSES));
        if (!Array.isArray(all)) throw new Error('no list');
        return all
          .filter(isObject)
          .filter(({ command }) => /kapsle run$/.test(String(command)))
          .map(({ pid, uids }) => ({ pid: String(pid), uids }));
      }

      test('[basics/03 §1.2.9] as the user `kapsle`: `GET /` is the setup page', RUN, async () => {
        const box = await container(installed);

        const page = await start(box, 'kapsle');

        // the page with the one form (03 §6.1)
        expect(page.body).toMatch(/<form[\s>]/);
      });

      test(
        '[03 §6.3] `POST /setup` answers 201, and the dynamic config is in `/var/lib/kapsle/`',
        RUN,
        async () => {
          const box = await container(installed);
          await start(box, 'kapsle');

          // 503 while the link of `bootstrap` to `main` still connects (29 §8)
          const answer = await vi.waitFor(async () => {
            const got = await ask(box, '/setup', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ port: 8080 }),
            });
            expect(got.status).not.toBe(503);
            return got;
          }, START);

          expect(answer.status, answer.body).toBe(201);
          const file = `${STATE}/config.dynamic.yaml`;
          expect(parse(await box.run('cat', file))).toMatchObject({ apis: { ws: { type: 'ws' } } });
          expect(await box.run('stat', '--format', '%U:%G', file)).toBe('kapsle:kapsle');
        },
      );

      test('[basics/01 §3.4] started as root, the daemon runs as `kapsle`', RUN, async () => {
        const box = await container(installed);
        const uid = await box.run('id', '--user', 'kapsle');

        await start(box, 'root');

        const running = await daemons(box);
        expect(running).not.toEqual([]);
        for (const { uids } of running) expect(uids).toEqual([uid, uid, uid]);
      });

      test('[basics/01 §3.4] started as another user it exits 1', RUN, async () => {
        const box = await container(installed);
        await serviceDirectories(box);

        const { code, stdout, stderr } = await box.try(
          ['timeout', '30', 'kapsle', 'run'],
          'nobody',
        );

        expect(code, stdout + stderr).toBe(1);
        // it is the refusal and no crash: it names the directory whose owner may run it
        expect(stderr).toContain(STATE);
      });

      test(
        '[07 §3] after logrotate the old lines are kept, and new ones arrive in `kapsle.log`',
        INSTALL,
        async () => {
          const box = await container(installed);
          await box.run('apt-get', 'install', '--yes', '--no-install-recommends', 'logrotate');
          const main = {
            dynamicConfig: true,
            bootstrap: { enabled: 'auto' },
            logging: { file: LOG },
          };
          const writeConfig = (drivers: Readonly<Record<string, unknown>>): Promise<string> =>
            box.shell(`cat > ${CONFIG} <<'EOF'\n${JSON.stringify({ main, drivers })}\nEOF`);
          await writeConfig({});
          await start(box, 'kapsle');
          const [daemon] = await daemons(box);
          if (daemon === undefined) throw new Error('no daemon');

          /** A reload with an entry of an unknown type: the daemon logs the issue with its id. */
          const logLineAbout = async (id: string): Promise<void> => {
            await writeConfig({ [id]: { type: 'no-such-type' } });
            // the one of the shell: plain Debian has no `/bin/kill`
            await box.shell(`kill -HUP ${daemon.pid}`);
            await vi.waitFor(async () => {
              expect(await box.run('cat', LOG)).toContain(id);
            }, START);
          };
          await logLineAbout('before-rotation');
          const old = (await box.run('cat', LOG)).split('\n');

          await box.run('logrotate', '--force', '/etc/logrotate.d/kapsle');

          await logLineAbout('after-rotation');
          const rotated = (await box.shell(`zcat -f ${LOG}?*`)).split('\n');
          expect(old.filter((line) => !rotated.includes(line))).toEqual([]);
        },
      );
    });
  });
});
