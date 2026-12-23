---
'@kapsle/module-sdk': patch
---

Add the kinds `driver`, `api` and `device` (`driverKind`, `apiKind`, `deviceKindDefinition`, `isDeviceType`), the `device` kit with `polled`, and `createKit`, with the types `DeviceKit`, `DevicePlugin` and `CreateKitOptions`. The plugin registry now hands `driver` and `api` factories the `hostKits` namespaces.
