---
'@kapsle/main': patch
---

Add `Daemon.reload()` (`DaemonReload`), which checks the config files again and applies what changed, without restarting the daemon or the instances that did not change.
