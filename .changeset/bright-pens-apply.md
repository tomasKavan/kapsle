---
'@kapsle/main': patch
---

`MainControl.validate` and `apply` work. `apply` checks the candidate, writes the dynamic file, a revision copy and new secrets, answers, and then reloads. With `dynamicConfig` off it rejects with `static-config`. After a rejected reload, `config.revision` is that of the dynamic file as read, so an `apply` from before a hand edit is `conflict`.
