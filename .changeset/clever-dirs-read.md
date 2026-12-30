---
'@kapsle/module-sdk': patch
'@kapsle/main': patch
---

Every instance gets `ctx.configDir`, the daemon's config directory. `fakeContext` takes it as the `configDir` option, `'/nonexistent'` by default, and `RunnerFactoryOptions` requires it.
