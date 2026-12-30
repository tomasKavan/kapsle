---
'@kapsle/simulator': patch
---

`Sim.addUnit` serves a unit from a `SimMemory`. The simulator reads discrete inputs (function code 2) and ignores writes to unit 0.
