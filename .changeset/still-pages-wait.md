---
'@kapsle/api-bootstrap': patch
---

A `ws` api that still runs and links `main` counts as existing, even when it is gone from the config. Until it is gone from both, `auto` keeps the setup page closed and `POST /setup` answers `ws-exists`.
