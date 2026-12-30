---
'@kapsle/driver-kv-store': patch
---

A relative `path` of a `kv-store` is now taken from the state directory, and the default is `kv/kv.db` there. As a service the default file stays `/var/lib/kapsle/kv/kv.db`; in user mode or with `KAPSLE_HOME` it is under that state directory.
