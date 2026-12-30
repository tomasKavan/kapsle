---
'@kapsle/main': patch
---

`kapsle` exports the types a plugin author needs, for `import type`: the public part of `module-sdk`, of the kits and of hardware definitions, and the new `DriverPlugin` and `ApiPlugin` with their kits. For a plugin's own tests it exports `createKit`, `isModuleDescriptor` and the kind definitions `wsExtensionKind`, `binderKind`, `handshakeKind` and `hwDefinitionKind`.
