---
'@kapsle/ws-kit': patch
---

Add `drain` to `WsListener` and `SessionHost`: new connections and requests are refused, and it resolves when those in flight are answered, after 2 s at the latest. A `WsExtension`'s `stop` runs on the api's `stop`, not on `drain`.
