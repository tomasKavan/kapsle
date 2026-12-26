---
'@kapsle/main': patch
---

`MainControl.validate` and `apply` work. `apply` checks the candidate, writes the dynamic file, a revision copy and new secrets, answers, and then reloads. With `dynamicConfig` off it rejects with `static-config`.
