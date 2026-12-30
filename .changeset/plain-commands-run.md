---
'@kapsle/main': patch
---

Add the command `kapsle run`, the bin of the package: it checks for Node 24 or newer, chooses service or user mode with its directories and user, and runs the daemon. SIGHUP reloads it, SIGTERM and SIGINT stop it. New exports include `runCommand`, `chooseDirectories`, `takeRunUser`, `checkNodeVersion` and `DaemonOptions.staticDefault`, with `FakeDirectoriesFs` and `FakeRunUser` in `@kapsle/main/testing`.
