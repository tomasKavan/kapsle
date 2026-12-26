---
'@kapsle/module-sdk': patch
'@kapsle/main': patch
---

An api can send `get`, `set` and `call` for an end client with `withClient`, and `links()` marks the links it must not relay as `private`. `CallHandle` gains `id`, `Runner` gains `setPrivateLinks`, and `FakeMessaging` gains `privateLinks`.
