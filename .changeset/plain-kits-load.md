---
'@kapsle/modbus-kit': patch
'@kapsle/main': patch
---

Add `loadDefinition` to the `modbus` namespace of the driver kit, so a driver plugin loads hardware definitions without importing `@kapsle/hw-definitions`.
