---
'@kapsle/hw-definitions': patch
'@kapsle/modbus-kit': patch
---

`resolveDefinition` resolves a union without a tag register: `mode: { fixed }` gives a `fixed` node, `mode: { zero, nonZero }` a `derived` node. `modbus-kit` does not read or write these two nodes yet.
