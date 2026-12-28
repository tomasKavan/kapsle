---
'@kapsle/line-kit': patch
---

`createLineTransport` now throws for `kind: 'serial'` in a worker thread. Opening a serial port there could abort the whole process.
