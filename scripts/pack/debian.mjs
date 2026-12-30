// Builds the Debian packages `kapsle` and `kapsle-unipi`: docs/dev/design/basics/01-Package.md §3.3.
//
//   npm run pack:debian     from a checkout after `npm ci`; builds the npm tarballs
//                             dist/kapsle-<version>.tgz (`pack:kapsle`)
//                             dist/kapsle-unipi-<version>.tgz
//                           and from them
//                             dist/kapsle_<Debian version>_all.deb
//                             dist/kapsle-unipi_<Debian version>_all.deb
//   node scripts/pack/debian.mjs --debian-version <version>
//                           prints the Debian version of an npm version and builds nothing:
//                           0.1.0-next.1 → 0.1.0~next.1 (basics/08 §3)
//
// It needs `dpkg-deb`. The sources of `kapsle` are in packages/main/debian/:
//   postinst, prerm, postrm     the package scripts
//   kapsle.service              the unit (basics/01 §3.5)
//   kapsle.logrotate            /etc/logrotate.d/kapsle
//   config.yaml                 the conffile /etc/kapsle/config.yaml
//
// The sources of `kapsle-unipi` are in packages/unipi/debian/:
//   postinst, postrm            the package scripts
//   owserver.conf               the conffile /etc/kapsle/owserver.conf
//   owserver.service.conf       /usr/lib/systemd/system/owserver.service.d/kapsle.conf
//   owserver.socket.conf        /usr/lib/systemd/system/owserver.socket.d/kapsle.conf
// `postinst` installs the `run.d` script from the npm package (kapsle/14 §4).
import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { addLicense, DIST, npm, pack, readJson, REPO, rewriteManifest, unpack } from './npm.mjs';

/** The npm prefix inside the package (basics/01 §3.2). */
const PREFIX = 'usr/lib/kapsle';
const INSTALLED = `${PREFIX}/lib/node_modules/kapsle`;
/** Where the daemon looks for system plugins (basics/01 §3.2). */
const SYSTEM_ROOT = `${PREFIX}/plugins/node_modules`;
// an install script could leave a file for the CPU of this machine only
const NPM_OPTIONS = ['--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund'];

/** apt sorts `~next.1` before the final version, and `-next.1` after it (basics/08 §3). */
const debianVersion = (version) => version.replace('-', '~');

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8' });

const versionOf = (name) => readJson(path.join(REPO, 'packages', name, 'package.json')).version;

/** Copies a file and creates the directory it goes to. */
function put(source, target) {
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(source, target);
}

/**
 * Builds a `.deb` in `dist/` from the sources in `packages/<from>/debian/`.
 *
 * - `scripts`: its package scripts
 * - `configs`: its conffiles in `/etc/kapsle/`; `conffiles`: those elsewhere
 * - `fields`: the lines of the control file that are its own
 * - `fill`: puts every other file into the package root
 */
function buildDeb({ name, version, from, scripts, configs, conffiles = [], fields, fill }) {
  const work = mkdtempSync(path.join(tmpdir(), `${name}-debian-`));
  try {
    const root = path.join(work, 'root');
    const inRoot = (file) => path.join(root, file);
    const source = (file) => path.join(REPO, 'packages', from, 'debian', file);
    fill({ root, inRoot, source, work });
    for (const file of configs) put(source(file), inRoot(`etc/kapsle/${file}`));
    put(path.join(REPO, 'LICENSE.md'), inRoot(`usr/share/doc/${name}/copyright`));
    const installedSize = run('du', ['-sk', '--apparent-size', root]).split('\t')[0];

    mkdirSync(inRoot('DEBIAN'));
    const control = `Package: ${name}
Version: ${debianVersion(version)}
Architecture: all
Maintainer: Kapsle maintainers <tomasKavan@users.noreply.github.com>
Installed-Size: ${installedSize}
Section: misc
Priority: optional
Homepage: https://github.com/tomasKavan/kapsle
${fields}`;
    writeFileSync(inRoot('DEBIAN/control'), control);
    const kept = [...configs.map((file) => `/etc/kapsle/${file}`), ...conffiles];
    writeFileSync(inRoot('DEBIAN/conffiles'), `${kept.join('\n')}\n`);
    // the same modes whatever the umask of this machine
    run('chmod', ['-R', 'u=rwX,go=rX', root]);
    for (const script of scripts) {
      put(source(script), inRoot(`DEBIAN/${script}`));
      chmodSync(inRoot(`DEBIAN/${script}`), 0o755);
    }
    // basics/01 §3.5; `postinst` sets the group
    chmodSync(inRoot('etc/kapsle'), 0o750);
    for (const file of configs) chmodSync(inRoot(`etc/kapsle/${file}`), 0o640);

    const deb = path.join(DIST, `${name}_${debianVersion(version)}_all.deb`);
    // xz, the default of Debian: Ubuntu's is zstd, which older tools do not read
    run('dpkg-deb', ['--root-owner-group', '-Zxz', '--build', root, deb]);
    process.stdout.write(`${deb}\n`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Installs the npm package `kapsle` into the package root. */
function installKapsle(root, version, work) {
  // npm gets the client of this version only after this build
  const client = pack(path.join(REPO, 'packages/client'), work);
  const prefix = path.join(root, PREFIX);
  mkdirSync(prefix, { recursive: true });
  const tarball = path.join(DIST, `kapsle-${version}.tgz`);
  npm(['install', '--global', '--prefix', prefix, ...NPM_OPTIONS, tarball, client], work);

  // npm's link; ours is /usr/bin/kapsle
  rmSync(path.join(prefix, 'bin'), { recursive: true });
  // it names files of this machine
  rmSync(path.join(prefix, 'lib/node_modules/.package-lock.json'), { force: true });
}

function buildKapsle() {
  const version = versionOf('main');
  buildDeb({
    name: 'kapsle',
    version,
    from: 'main',
    scripts: ['postinst', 'prerm', 'postrm'],
    configs: ['config.yaml'],
    conffiles: ['/etc/logrotate.d/kapsle'],
    // adduser: the user in `postinst`; procps: `/bin/kill` in the unit
    fields: `Depends: nodejs (>= 24), adduser, procps
Recommends: kapsle-unipi
Conflicts: evok
Description: plugin platform for drivers, devices and services
 Kapsle wraps drivers, devices and services behind one common interface for
 clients. This package holds the daemon, its systemd service and the built-in
 plugins.
`,
    fill({ root, inRoot, source, work }) {
      installKapsle(root, version, work);
      const { bin } = readJson(inRoot(`${INSTALLED}/package.json`));
      mkdirSync(inRoot('usr/bin'));
      symlinkSync(
        path.join(path.relative('usr/bin', INSTALLED), bin.kapsle),
        inRoot('usr/bin/kapsle'),
      );
      put(source('kapsle.service'), inRoot('usr/lib/systemd/system/kapsle.service'));
      put(source('kapsle.logrotate'), inRoot('etc/logrotate.d/kapsle'));
    },
  });
}

/** Builds the npm tarball of `@kapsle/unipi` in `dist/`; returns its path. */
function packUnipi(work) {
  const stage = path.join(work, 'unipi');
  unpack('unipi', stage, work);
  rewriteManifest(stage);
  addLicense(stage);
  const tarball = pack(stage, DIST);
  process.stdout.write(`${tarball}\n`);
  return tarball;
}

/** Installs `@kapsle/unipi` and what it depends on into the system root of the package. */
function installUnipi(root, work) {
  const project = path.join(work, 'plugins');
  mkdirSync(project);
  // npm installs into the nearest directory with a manifest
  writeFileSync(path.join(project, 'package.json'), '{ "private": true }\n');
  npm(['install', ...NPM_OPTIONS, packUnipi(work)], project);

  const modules = path.join(project, 'node_modules');
  // it names files of this machine
  rmSync(path.join(modules, '.package-lock.json'), { force: true });
  // links to the commands of dependencies, which nothing calls
  rmSync(path.join(modules, '.bin'), { recursive: true, force: true });
  const systemRoot = path.join(root, SYSTEM_ROOT);
  mkdirSync(path.dirname(systemRoot), { recursive: true });
  renameSync(modules, systemRoot);
}

/** Builds `kapsle-unipi`: `@kapsle/unipi` and what it depends on, in the system root. */
function buildKapsleUnipi() {
  const version = versionOf('unipi');
  buildDeb({
    name: 'kapsle-unipi',
    version,
    from: 'unipi',
    scripts: ['postinst', 'postrm'],
    configs: ['owserver.conf'],
    fields: `Depends: kapsle (>= ${debianVersion(version)})
Recommends: unipi-os-configurator, owserver
Description: Unipi controllers for Kapsle
 The driver of the controller's own inputs and outputs, the definitions of
 Unipi hardware, and autogen, which writes the hardware configuration of the
 controller. It also sets up owserver for the 1-Wire chip.
`,
    fill({ root, inRoot, source, work }) {
      installUnipi(root, work);
      for (const unit of ['owserver.service', 'owserver.socket']) {
        put(source(`${unit}.conf`), inRoot(`usr/lib/systemd/system/${unit}.d/kapsle.conf`));
      }
    },
  });
}

const { values } = parseArgs({ options: { 'debian-version': { type: 'string' } } });
if (values['debian-version'] === undefined) {
  buildKapsle();
  buildKapsleUnipi();
} else {
  process.stdout.write(`${debianVersion(values['debian-version'])}\n`);
}
