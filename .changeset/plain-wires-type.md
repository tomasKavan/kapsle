---
'@kapsle/client': patch
'@kapsle/module-sdk': patch
---

Add the wire types of the WS API to `client`: `ApiAddress`, `ClientHello`, `ServerHello`, `Limits`, `Control`, `WireRequest`, `WireProof`, `WireResponse`, `WireEvent` and `WireError`. `Method`, `ErrorKind` and `ResponseError` move to `client`; `module-sdk` re-exports them.
