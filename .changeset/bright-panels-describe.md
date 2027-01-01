---
'@kapsle/ui-sdk': patch
'@kapsle/ui': patch
---

Add the contract of the Inspector plugins. `@kapsle/ui-sdk/descriptor` has the descriptor types and `InspectorDriverPlugin`, `InspectorAppPlugin`, `InspectorConfigPlugin` and `InspectorExtensionPlugin`. `@kapsle/ui-sdk` has the types of the browser modules and of the host, and re-exports `checkValue` and the types they use from `@kapsle/client`. `vue` is a peer dependency. `@kapsle/ui` defines the kinds `inspector-driver`, `inspector-app`, `inspector-config` and `inspector-extension`; a descriptor that breaks a rule is refused when the plugin resolves. The fake hosts in `testing` and `inspectorHostContract` in `testing/contract` are for tests in this repository and not published.
