---
'@kapsle/main': patch
---

A staged plugin generation without user packages is now accepted at the start. Before, the removal of the last package was refused, because `npm` then leaves the root entry out of `package-lock.json`.
