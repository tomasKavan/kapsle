---
'@kapsle/main': patch
'@kapsle/plugin-stage': patch
---

Add `promoteGeneration`, which makes a staged plugin generation `current` or refuses it, with the type `PromoteGenerationInput`; `resolveUserRoot`, which gives the user root the daemon will start with; and `tryLock`, the plugin stage lock.
