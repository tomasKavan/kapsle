---
'@kapsle/hw-definitions': patch
'@kapsle/module-sdk': patch
---

Add `loadChipDefinition`, which reads and checks one 1-Wire chip file, ship `onewire/dallas/ds18b20` and `onewire/maxim/ds2438`, and reserve the namespaces `dallas` and `maxim`.
