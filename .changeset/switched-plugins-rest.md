---
'@kapsle/plugin-stage': patch
'@kapsle/main': patch
---

Add `changePluginsJson`, which enables or disables one package in `plugins.json` under the plugin stage lock and replaces a broken file, with the types `ChangePluginsJsonInput`, `ChangePluginsJsonResult`, `DecidePluginsJson`, `PluginsJsonDecision` and `PluginsJsonPreview`. `replaceFile` moves to `@kapsle/plugin-stage` from `@kapsle/main`.
