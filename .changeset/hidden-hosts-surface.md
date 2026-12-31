---
'@kapsle/plugin-stage': patch
---

`stageInstall` refuses a package that brings `kapsle` or an `@kapsle/*` package along under another key, for example with `"h": "npm:@kapsle/home@^1"`.
