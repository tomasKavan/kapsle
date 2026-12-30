---
'@kapsle/main': patch
---

The daemon reads the secrets file at start and reload, and `config check` reads it too. A hand edit of the dynamic file becomes a new revision: the file is written back, a copy is kept under `config/revisions/`, plain secrets move to the secrets file, and old revisions and unused secrets are pruned.
