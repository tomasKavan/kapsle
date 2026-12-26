---
'@kapsle/main': patch
---

`checkInstances` puts the stored value in place of a secret ref, and a ref with no value for its entry is `sensitive-missing`. Add the types `Secret` and `Secrets`, and the optional `CheckInstancesInput.secrets`.
