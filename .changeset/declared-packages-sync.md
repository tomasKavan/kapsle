---
'@kapsle/plugin-stage': patch
'@kapsle/main': patch
---

Add `stageSync`, which stages a plugin generation with exactly the declared `main.plugins.packages`, and `builtFromPackages`, which tells whether a generation was built from them. At startup the daemon gives the issue `plugins-drift` when `current` was not. This issue and `plugins-json-invalid` are in `main:config` until a restart. `checkGeneration` moves to `@kapsle/plugin-stage` from `@kapsle/main`.
