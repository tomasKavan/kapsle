---
'@kapsle/ws-kit': patch
---

The session host serves `SUBSCRIBE` and `UNSUBSCRIBE`, sends events, `$links` and call progress, follows a driver that is lost and returns, and closes a client that stays too slow with 4429. A `WsExtension` may add `beforeIntrospect`, `afterIntrospect` and `onPush`. `SessionHostOptions` takes `highWaterBytes` and `stallMs`, a `WireConnection` may report its buffer with `bufferedBytes` and `onDrain`, and `FakeWireClient` can `pause` and `resume`.
