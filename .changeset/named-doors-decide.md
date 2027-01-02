---
'@kapsle/api-ws': minor
'@kapsle/api-bootstrap': patch
---

A `ws` api needs exactly one extension that decides who may connect (`role: 'auth'`); none or two is a config issue. The new built-in extension `public` lets everyone in, with no login. An extension with `needsPublicUrl` also needs `publicUrl` in the config.

**Breaking:** a `ws` api with no such extension is refused, also one that an earlier `/setup` created. To keep it open to everyone, add `public` by hand: `extensions: [{ use: public }, { use: inspector }]`.

`POST /setup` now writes `public` and `inspector`, and the setup page warns that anyone on the network, and any website they open, can control the node.
