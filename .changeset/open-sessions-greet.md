---
'@kapsle/ws-kit': patch
---

Add the session protocol of the WS API: `createSessionHost` takes a connection from the client hello to the close, with limits, close codes and extensions (`WsExtension`, `ws.refusal`). `FakeWireClient` is in `@kapsle/ws-kit/testing`.
