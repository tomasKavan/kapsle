---
'@kapsle/driver-kit': patch
'@kapsle/main': patch
---

Add the `driverKit` namespace (`DriverKitLib`), so a plugin gets the driver kit without importing `@kapsle/driver-kit` at runtime, and `DriverKit.remote` / `.remoteDevice`.
