---
'@kapsle/module-sdk': patch
'@kapsle/main': patch
---

Every instance gets `ctx.stateDir`, the daemon's state directory. `fakeContext` takes it as the `stateDir` option, `'/nonexistent'` by default, and `RunnerFactoryOptions` requires it.
