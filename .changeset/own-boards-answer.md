---
'@kapsle/driver-onboard': patch
---

Add the `onboard` driver, which reaches the controller's own I/O sections over Modbus TCP to `unipitcp`. It takes them from `autogen-onboard.yaml` or from a manual config, and retries the handshake of each section every 5 s.
