---
'@kapsle/unipi': patch
---

Add `autogen`, which reads the Unipi product facts, writes `autogen-onboard.yaml` and, when `owserver` is installed, `autogen-onewire.yaml` to `/etc/kapsle`, then restarts the daemon. Its `run.d` script is part of the package.
