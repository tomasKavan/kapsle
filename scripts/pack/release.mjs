// Builds all release files of docs/dev/design/basics/08-Release.md §3.
//
//   npm run pack:release    from a checkout after `npm ci`; builds, then writes to dist/
//                             kapsle-<version>.tgz         kapsle_<Debian version>_all.deb
//                             kapsle-unipi-<version>.tgz   kapsle-unipi_<Debian version>_all.deb
//                             kapsle-client-<version>.tgz  SHA256SUMS
//                             kapsle-ui-sdk-<version>.tgz
//
// SHA256SUMS has the format of `sha256sum` and lists the six others by plain name. Every other
// `.tgz` and `.deb` is removed from dist/. The workflow `main` and the rig job `build` call it.
throw new Error('NotImplemented: pack:release');
