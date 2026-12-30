---
'@kapsle/modbus-kit': patch
---

A kind with a binder now gets the generic walk for every field the binder does not return. Add `WireBindCtx.outcomeOf`, which turns the outcome of a write into the answer of a `CALL`. A `CALL` before `markReady()` answers `unreachable` instead of `internal-error`.
