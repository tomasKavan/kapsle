---
'@kapsle/rig': patch
---

Add `Rig.selfCheck()`: it tells a broken chip of the host, a DUT that does not answer over SSH and a broken wire apart, and names the wire. `FakeDutSsh` has I/O files, registers and the service `kapsle`, and the new `FakeRigWires` joins outputs to inputs as `rig.yaml` says.
