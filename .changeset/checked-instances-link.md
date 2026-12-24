---
'@kapsle/main': patch
'@kapsle/module-sdk': patch
---

Add the instance checks of startup: `checkInstances`, `linkInstances`, `checkConfig` and `hostKits`, with the types `CheckInstancesInput`, `CheckedInstance`, `InstanceCheck`, `InstanceLinks`, `LinkedInstance` and `CheckConfigInput`; `leftOutDrivers` in `MergedConfig`; and `Configurable.declaredResources`.
