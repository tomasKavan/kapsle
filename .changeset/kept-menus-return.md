---
'@kapsle/ui': patch
---

The WS extension `inspector` keeps the data of the Inspector. `$ext.inspector.user.<key>` is the data of the session's user and is refused with `no-user` without an auth extension; `$ext.inspector.shared.<key>` is common to all. Both take `GET`, `SET` and `SUBSCRIBE`, a `SET` of `null` removes the key, and a `GET` of `$ext.inspector.user` or `$ext.inspector.shared` lists the keys. A `SET` over a limit is refused with `limit-exceeded`: 64 KiB per value, 128 characters per key, and 64 keys and 256 KiB per user.

`$ext.inspector.shared.apps` holds the app instances. A `SET` with a new or changed instance that is wrong is refused with `invalid-instance`; on read, an instance that is no longer valid carries `issues`.
