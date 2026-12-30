---
'@kapsle/module-sdk': patch
---

A `defines` entry may have `keptOutside: true`, and `Manifest.kinds` carries it. Any other value makes the `kapsle` block malformed. The registry rejects every plugin of a kind whose `KindDefinition.keptOutside` differs from its `defines` entry.
