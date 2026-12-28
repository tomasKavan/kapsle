---
'@kapsle/hw-definitions': patch
---

`resolveDefinition` resolves a union without a tag register: `mode: { fixed }` gives a `fixed` node, `mode: { zero, nonZero }` a `derived` node.
