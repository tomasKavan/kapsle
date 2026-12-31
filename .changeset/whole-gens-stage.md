---
'@kapsle/plugin-stage': patch
---

Add `stageInstall`, `stageRemoval`, `stageRollback` and `discardNext`: they build the next plugin generation, check it and point `next` at it. `readPluginsJson` and `assembleRoots` move here from `@kapsle/main`.
