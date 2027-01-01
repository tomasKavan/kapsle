---
'@kapsle/rig': patch
---

Add `createHostIo`, the real `HostIo` of the rig host: it moves the relays, inputs and analog channels of the Unipi 1.1 and both EMO-R8 over the drivers of the kernel. Files and commands are behind the interface `HostSystem`.
