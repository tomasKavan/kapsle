---
'@kapsle/driver-dali': patch
---

`dali.commissioning` has `discoverNextDevice`, `setShortAddress`, `freeShortAddress` and `freeAllShortAddresses`, to find gears and give them short addresses. A saved address that gets a new gear is sent its stored `fadeTime`, `fadeRate` and `groups`.
