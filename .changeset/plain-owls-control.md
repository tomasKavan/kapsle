---
'@kapsle/main': patch
---

Give the `main` driver `ctx.mainControl`: the `config` and `instances` readings, `restart`, `reload` and `restartDaemon`. `validate` and `apply` are not implemented yet. `Runner` gains `lastError`, `pid`, `threadId` and `onStateChange`.
