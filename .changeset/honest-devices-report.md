---
'@kapsle/module-sdk': minor
'@kapsle/driver-kit': patch
---

Add `$unreachable`: a driver lists the devices it can't reach with `DriverKit.setReachable`, and `watchDevice` answers `false` for them. `IntrospectionSource` requires the new member `watchUnreachable`.
