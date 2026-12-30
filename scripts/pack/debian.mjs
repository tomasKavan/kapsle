// Builds the Debian package `kapsle`: docs/dev/design/basics/01-Package.md §3.3.1.
//
//   npm run pack:debian     from a checkout after `npm ci`; builds the npm tarball (`pack:kapsle`)
//                           and from it dist/kapsle_<Debian version>_all.deb
//   node scripts/pack/debian.mjs --debian-version <version>
//                           prints the Debian version of an npm version and builds nothing:
//                           0.1.0-next.1 → 0.1.0~next.1 (basics/08 §3)
//
// The sources of the package are in packages/main/debian/:
//   postinst, prerm, postrm     the package scripts; one that is not needed is left out
//   kapsle.service              the unit (basics/01 §3.5)
//   kapsle.logrotate            /etc/logrotate.d/kapsle
//   config.yaml                 the conffile /etc/kapsle/config.yaml

throw new Error('NotImplemented: pack-debian');
