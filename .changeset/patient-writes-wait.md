---
'@kapsle/driver-kit': patch
---

Add `SourceTimeout`, which an `onSet` throws when nobody can say whether the write was applied: the `SET` answers `timeout`.
