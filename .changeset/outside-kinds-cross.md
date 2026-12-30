---
'@kapsle/main': patch
---

A plugin of a kind with `keptOutside: true` resolves in a worker too. The key was lost when the manifest was sent to the worker, so the registry there rejected every plugin of such a kind.
