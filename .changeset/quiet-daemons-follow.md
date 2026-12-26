---
'@kapsle/module-sdk': patch
'@kapsle/main': patch
---

A module can read the daemon's log file with `ctx.daemonLogFile()`, which follows a reload of `main.logging.file`. `Runner` gains `setDaemonLogFile`, and `fakeContext` takes a `daemonLogFile` option.
