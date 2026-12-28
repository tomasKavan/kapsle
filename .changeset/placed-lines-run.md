---
'@kapsle/main': patch
---

An instance with a `serial:` resource and no `run` now runs in `child_process`. `run: worker_thread` written with one is the config issue `serial-needs-process`. `DriverEntry.runLeftOut` is `true` for an entry with no `run`.
