---
'@kapsle/module-sdk': patch
---

Add `Values.plugin` with the type `PluginRef`. The plugin registry now fails to load a plugin whose `config` refers to a kind that is unknown or not nestable.
