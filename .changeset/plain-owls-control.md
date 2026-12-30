---
'@kapsle/main': patch
---

Give the `main` driver `ctx.mainControl`: the `config` and `instances` readings, `restart`, `reload` and `restartDaemon`. `Runner` gains `lastError`, `pid`, `threadId` and `onStateChange`.
