---
'@kapsle/ws-kit': patch
'@kapsle/main': patch
---

WS API extensions can declare `$ext.` addresses and get an `ExtensionContext`: `kv`, the drivers as clients see them and their private links. Adds `createExtensionContexts`, `SessionHostOptions.contexts` and the types `ApiAddressDecl`, `ApiRequestCtx`, `DriverAccess`, `ExtensionContext`, `ExtensionContexts`, `ExtensionContextsOptions`, `Subscription`, `WsExtensionDescriptor` and `WsExtensionPlugin`; `WsExtension` may add `apiAddresses`, `onApiRequest` and `stop`. `hostKits.api.ws` is now the `ws-kit` library.
