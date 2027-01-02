---
'@kapsle/ui-sdk': patch
'@kapsle/ui': patch
---

The Inspector loads its plugins. It imports the extensions, connects to the node, runs the `background` of each app instance and opens an app under `/ui/apps/<appId>`. A plugin that fails to load does not stop the others; the page of a failed app shows the error and the package. Notifications go to the browser console for now, `confirm` answers `false` and `askProof` answers `null`.

Add `useInspector()` to `@kapsle/ui-sdk`: the host of the module, for its views. `provideInspector()` sets what it returns.
