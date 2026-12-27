---
'@kapsle/main': patch
---

The `config` reading shows both files as last read, also after a rejected reload. An apply first reads the dynamic file again: a hand edit that no reload has read gets its own revision, and the apply is `conflict`.
