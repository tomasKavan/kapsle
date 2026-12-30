---
'@kapsle/main': patch
---

A value that a plugin newly marks `sensitive` is moved to the secrets file, in the dynamic file and in every kept revision copy, without a new revision. A move that fails is retried at the next reload; until then the snapshot lists the copies that still hold the value in `unmoved`.
