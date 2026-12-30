---
'@kapsle/module-sdk': patch
'@kapsle/driver-main': patch
---

`ControlSnapshot` has the optional `unmoved`. The `main` driver leaves the revisions it names out of `revisions`, and answers `unknown-revision` to `revision` and `rollback` of them.
