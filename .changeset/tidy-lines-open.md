---
'@kapsle/line-kit': patch
'@kapsle/main': patch
---

Add `createLineTransport`, the serial and TCP byte transport with reconnect, and give it to driver plugins as `driver.line`. `@kapsle/line-kit/testing` has `FakeLineTransport`.
