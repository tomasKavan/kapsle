---
'@kapsle/rig': patch
---

Add the library of the hardware rig: `parseRigFile` checks `rig.yaml`, and `createRig` drives its wires, its cuts and the DUT in use. `@kapsle/rig/testing` has `FakeHostIo` and `FakeDutSsh`. The placeholder `packageName` is gone.
