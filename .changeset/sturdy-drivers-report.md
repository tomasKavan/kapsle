---
'@kapsle/driver-kit': patch
'@kapsle/driver-dali': patch
'@kapsle/driver-onewire': patch
---

Add `kit.setHealth` to the driver kit, which then serves `$health`. The DALI and 1-Wire drivers report through it, and now also emit their state at start-up.
