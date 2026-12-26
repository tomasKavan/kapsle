# Hardware rig (Tier 3)

Two machines. The **host** runs the tests and switches wires and power. The **DUT** (device under test) runs `kapsle`, installed from the Debian packages of the tested commit.

```text
GitHub ── job ──▶ host: Raspberry Pi 4 + Unipi 1.1 ── SSH, WS API, wires ──▶ DUT: Patron M527
```

Rules:
- The host shares no code with what it measures: no `kapsle`, no Evok, no Modbus on it. Otherwise one bug could hide another.
- Nobody touches a wire during a run. What a test must break, a relay breaks.
- The rig runs when the maintainer starts it, and before a release. It never runs for a PR.

## Index

- [`01-Hardware.md`](01-Hardware.md) - Machines, wiring, setup.
- [`02-Library.md`](02-Library.md) - `rig.yaml`, the library `@kapsle/rig`, the test cases.
- [`03-Runs.md`](03-Runs.md) - The private repository, a run, its results, the release gate.
