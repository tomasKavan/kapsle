---
'@kapsle/driver-main': patch
'@kapsle/module-sdk': patch
'@kapsle/plugin-stage': patch
---

The `main` driver has the reading `packages`: the installed plugin packages with their status, who uses them, and the changes that wait for a restart. `AssembledPackage` has `requires`, `defines` and `contributes`, also for a package that is not `active`. `@kapsle/plugin-stage` exports `readPointer` and `GenerationPointer`.
