---
'@kapsle/api-bootstrap': patch
---

`main.bootstrap` may be left without `listen`: `{ enabled: auto }` is a whole config and listens on `0.0.0.0:8088`.
