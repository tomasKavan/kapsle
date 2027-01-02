---
'@kapsle/ws-kit': patch
---

The upgrade to `/ws` accepts any `Origin`; an extension finds the header in `session.upgrade.headers`. A GET on a `.local` name is redirected only when `publicUrl` is set; without it, the page is served on that name.

`WsExtensionDescriptor` has the optional `role: 'auth'` (the extension decides who may connect) and `needsPublicUrl: true`. The guard of the kind refuses any other value.
