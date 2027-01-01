---
'@kapsle/driver-main': patch
---

The `main` driver has the methods `removePackage`, `enablePackage`, `disablePackage`, `discardStaged` and `rollbackPackages`: remove a plugin package or switch it on and off, drop what waits for a restart, and go back to the previous packages. A restart activates the change. One that would take the plugin of a static entry away is `in-use`.
