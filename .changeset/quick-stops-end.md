---
'@kapsle/ws-kit': patch
---

`WsListener.stop` resolves within 2.5 s: the extensions, the open sockets and the mDNS withdrawal are stopped at once, and a `WsExtension`'s `stop` is waited for at most 2 s.
