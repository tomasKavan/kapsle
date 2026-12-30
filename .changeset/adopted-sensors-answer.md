---
'@kapsle/driver-onewire': patch
---

Add `store` and `remove` to the `onewire` driver: adopted devices are kept across restarts, grouped per chip and read by a scan loop, and are `unreachable` while they do not answer.
