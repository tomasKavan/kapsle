---
'@kapsle/main': patch
---

Add the messaging dispatcher (`createDispatcher`): requests, subscriptions with coalescing, call progress and links. `LinkSocket`, `LinkPeer` and `LinkConnector` gain `isBlocked()`; `FakeLinkNet` in `@kapsle/main/testing` can join its two sides.
