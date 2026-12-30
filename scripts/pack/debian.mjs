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
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { DIST, npm, pack, readJson, REPO } from './npm.mjs';

const SOURCES = path.join(REPO, 'packages/main/debian');
/** The npm prefix inside the package (basics/01 §3.2). */
const PREFIX = 'usr/lib/kapsle';
const INSTALLED = `${PREFIX}/lib/node_modules/kapsle`;

/** apt sorts `~next.1` before the final version, and `-next.1` after it (basics/08 §3). */
const debianVersion = (version) => version.replace('-', '~');

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8' });

/** Copies a file and creates the directory it goes to. */
function put(source, target) {
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(source, target);
}

/** Installs the npm package `kapsle` into the package root. */
function installKapsle(root, version, work) {
  // npm gets the client of this version only after this build
  const client = pack(path.join(REPO, 'packages/client'), work);
  const prefix = path.join(root, PREFIX);
  mkdirSync(prefix, { recursive: true });
  const tarball = path.join(DIST, `kapsle-${version}.tgz`);
  // an install script could leave a file for the CPU of this machine only
  const options = ['--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund'];
  npm(['install', '--global', '--prefix', prefix, ...options, tarball, client], work);

  // npm's link; ours is /usr/bin/kapsle
  rmSync(path.join(prefix, 'bin'), { recursive: true });
  // it names files of this machine
  rmSync(path.join(prefix, 'lib/node_modules/.package-lock.json'), { force: true });
}

// adduser: the user in `postinst`; procps: `/bin/kill` in the unit
const control = (version, installedSize) => `Package: kapsle
Version: ${debianVersion(version)}
Architecture: all
Maintainer: Kapsle maintainers <tomasKavan@users.noreply.github.com>
Installed-Size: ${installedSize}
Depends: nodejs (>= 24), adduser, procps
Recommends: kapsle-unipi
Conflicts: evok
Section: misc
Priority: optional
Homepage: https://github.com/tomasKavan/kapsle
Description: plugin platform for drivers, devices and services
 Kapsle wraps drivers, devices and services behind one common interface for
 clients. This package holds the daemon, its systemd service and the built-in
 plugins.
`;

function buildKapsle(version) {
  const work = mkdtempSync(path.join(tmpdir(), 'kapsle-debian-'));
  try {
    const root = path.join(work, 'root');
    const inRoot = (file) => path.join(root, file);
    const source = (name) => path.join(SOURCES, name);
    installKapsle(root, version, work);

    const { bin } = readJson(inRoot(`${INSTALLED}/package.json`));
    mkdirSync(inRoot('usr/bin'));
    symlinkSync(
      path.join(path.relative('usr/bin', INSTALLED), bin.kapsle),
      inRoot('usr/bin/kapsle'),
    );
    put(source('kapsle.service'), inRoot('usr/lib/systemd/system/kapsle.service'));
    put(source('kapsle.logrotate'), inRoot('etc/logrotate.d/kapsle'));
    put(source('config.yaml'), inRoot('etc/kapsle/config.yaml'));
    put(path.join(REPO, 'LICENSE.md'), inRoot('usr/share/doc/kapsle/copyright'));
    const installedSize = run('du', ['-sk', '--apparent-size', root]).split('\t')[0];

    mkdirSync(inRoot('DEBIAN'));
    writeFileSync(inRoot('DEBIAN/control'), control(version, installedSize));
    writeFileSync(inRoot('DEBIAN/conffiles'), '/etc/kapsle/config.yaml\n/etc/logrotate.d/kapsle\n');
    // the same modes whatever the umask of this machine
    run('chmod', ['-R', 'u=rwX,go=rX', root]);
    for (const name of ['postinst', 'prerm', 'postrm']) {
      put(source(name), inRoot(`DEBIAN/${name}`));
      chmodSync(inRoot(`DEBIAN/${name}`), 0o755);
    }
    // basics/01 §3.5; `postinst` sets the group
    chmodSync(inRoot('etc/kapsle'), 0o750);
    chmodSync(inRoot('etc/kapsle/config.yaml'), 0o640);

    const deb = path.join(DIST, `kapsle_${debianVersion(version)}_all.deb`);
    // xz, the default of Debian: Ubuntu's is zstd, which older tools do not read
    run('dpkg-deb', ['--root-owner-group', '-Zxz', '--build', root, deb]);
    process.stdout.write(`${deb}\n`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Builds `kapsle-unipi`: `@kapsle/unipi` and what it depends on, in the system root. */
function buildKapsleUnipi() {
  throw new Error('NotImplemented: pack-debian-unipi');
}

const { values } = parseArgs({ options: { 'debian-version': { type: 'string' } } });
if (values['debian-version'] === undefined) {
  buildKapsle(readJson(path.join(REPO, 'packages/main/package.json')).version);
  buildKapsleUnipi();
} else {
  process.stdout.write(`${debianVersion(values['debian-version'])}\n`);
}
