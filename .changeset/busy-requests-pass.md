---
'@kapsle/ws-kit': patch
---

The session host relays `GET`, `SET` and `CALL` to the drivers, never to the `kv` link, a private link or a forbidden field. `SessionHostOptions` now needs `messaging`, and a `WsExtension` may add `beforeRequest` and `afterRequest`.
