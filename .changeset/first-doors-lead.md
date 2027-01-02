---
'@kapsle/api-bootstrap': patch
---

The `ws` api that `POST /setup` creates has the `inspector` extension, so the setup leads to the Inspector. The setup page waits until the new api answers, at most 30 s, and then goes to its URL.
