# `@kapsle/hw-definitions`

What the hardware *is*: definition files that say what a unit has and at which addresses. The package owns the `hw-definition` plugin kind and `loadDefinition`, which reads and checks one file. Design: [38](/docs/dev/design/kapsle/38-Hardware-definitions.md).

**Depends on:** `module-sdk` only, never on a driver or an api.
