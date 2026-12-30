# Simulator

`@kapsle/simulator` plays the devices, so Tier 2 tests need no hardware ([basics/03 §1.2](../basics/03-Testing.md#12-tier-2-simulator-testing)).

| File | Simulates |
|---|---|
| [`01-Modbus.md`](01-Modbus.md) | Modbus slaves over TCP and serial, faults, a raw line |
| [`02-Onewire.md`](02-Onewire.md) | the 1-Wire bus |
| [`03-Unipi-device.md`](03-Unipi-device.md) | Unipi boards and sensors, built from the register maps |

## Independence (RT-15)

The simulator shares no code with what it measures. It has its own framer, CRC and value encoding, and takes the addresses of a device from the vendor maps. **Do not "fix" the duplication.**

| It does not import | Because |
|---|---|
| `modbus-kit`, `line-kit` | a bug in a shared framer is the same on both sides, and the test passes |
| `hw-definitions` | a wrong address in a definition is also wrong in the simulator |
| any `*/testing` fake | a fake is our belief about the code under test |

The contract suites run `modbus-kit` and `line-kit` against the simulator ([basics/03 §1.2.7](../basics/03-Testing.md#127-contract-tests-over-the-simulator)). The fake, the kit and the simulator are three implementations that must agree.

## Fidelity

| Reproduced | Not reproduced |
|---|---|
| the register map of each model | electrical effects: noise, termination, levels |
| line and slave faults ([01 §5](01-Modbus.md#5-faults)) | real timing, baud-rate pacing |
| a unit that disappears | device logic kapsle does not depend on (e.g. the watchdog countdown) |

## What it cannot prove

Only the hardware rig (Tier 3) can.

- That a vendor map matches the real board.
- How a real board or `unipitcp` answers outside its map.
- Latency, throughput and turnaround time.
- Behaviour of the electrical line.
