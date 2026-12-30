---
'@kapsle/modbus-kit': patch
---

`fixed` and `derived` nodes of a resolved definition are read and written. A `SET` that switches a `derived` mode turns the old register off before it sets the new one.
