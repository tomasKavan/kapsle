---
'@kapsle/driver-dali': patch
---

A `dali.gear` has `groups`, the numbers of the groups it is in. A successful `SET` of `fadeTime`, `fadeRate` or `groups` is kept in the gear record and sent to the gear again at start-up, which also reads the gear's groups and level.
