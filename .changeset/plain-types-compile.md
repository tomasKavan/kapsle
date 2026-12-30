---
'@kapsle/hw-definitions': patch
'@kapsle/main': patch
'@kapsle/module-sdk': patch
'@kapsle/unipi': patch
---

The published types compile with plain `strict`. A plugin author no longer needs `skipLibCheck` or `exactOptionalPropertyTypes`. `Entry` and `RawFeature` are intersections now; their fields stay as they are.
