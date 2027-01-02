---
'@kapsle/ws-kit': patch
'@kapsle/ui': patch
---

An extension sees the ids of all extensions in its api's list, in their order, as `ctx.api.extensions`. `createExtensionContexts` needs the list in its new option `extensions`.

The Inspector leaves out an `inspector-extension` when its `ws-extension` is not in the api's list. That is no conflict and no error, and the plugin is used once the extension is in the list.
