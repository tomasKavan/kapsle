---
'@kapsle/driver-main': patch
'@kapsle/module-sdk': patch
'@kapsle/plugin-stage': patch
---

The `main` driver has the methods `inspectPackage` and `installPackage`: a preview of a plugin package from npm or a `.tgz`, and its install or update, which a restart activates. `@kapsle/plugin-stage` exports `readPackageLock` with the types `LockPackages`, `LockEntry` and `DependencyLists`; `@kapsle/module-sdk` exports `unmetRequirement`.
