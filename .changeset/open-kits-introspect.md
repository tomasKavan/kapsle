---
'@kapsle/driver-kit': patch
---

Answer `GET $introspect` with the devices, kinds and groups, or with the changes since a given generation. Each bind, unbind and group change now emits a `DriverKitChange`. `since` on any other request is `bad-payload`.
