# Hardware rig (Tier 3)

Three machines. The **host** runs the tests and switches wires and power. Each **DUT** (device under test) runs `kapsle`, installed from the Debian packages of the tested commit. One run tests both, one after the other.

```text
GitHub ── job ──▶ host MC.01: Raspberry Pi 4 + Unipi 1.1 ──┬── SSH, WS API, wires ──▶ DUT 1, MC.02: Patron M527
                                                           └── SSH, WS API, wires ──▶ DUT 2, MC.03: Neuron L203
```

Rules:
- The host shares no code with what it measures: no `kapsle`, no Evok, no Modbus on it. Otherwise one bug could hide another.
- Nobody touches a wire during a run. What a test must break, a relay breaks.
- The rig runs when the maintainer starts it, and before a release. It never runs for a PR.

## Index

- [`01-Hardware.md`](01-Hardware.md) - Names, machines, wiring, setup.
- [`02-Library.md`](02-Library.md) - `rig.yaml`, the library `@kapsle/rig`, the test cases.
- [`03-Runs.md`](03-Runs.md) - The private repository, a run, its results, the release gate.
