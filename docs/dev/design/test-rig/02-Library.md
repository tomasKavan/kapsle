# Library and tests

`@kapsle/rig` ([`/packages/rig`](/packages/rig/README.md)) drives the wires and the power. It is a library in the test process; there is no service. It imports nothing of ours.

## 1. `rig.yaml`

It names every wire. Tests use the names, never a terminal.

```yaml
dut: { host: 192.0.2.10, ssh: root, ws: 8401 }

power:                              # normally closed: relay on = off
  dut:       { relay: 1 }
  xs51:      { relay: 2 }
  onewire-b: { relay: 3 }
  dali-bus:  { relay: 4 }

links:                              # host ↔ device
  di-1.2: { drive: relay 5,  dut: 'PLC:1.unipi.di.02' }
  ro-2.1: { read: input 1,   dut: 'PLC:2.unipi.ro.01' }
  do-1.1: { read: input 6,   dut: 'PLC:1.unipi.do.01', invert: true }
  xs51-ro-1.1: { read: input 10, dut: 'EXT:1.unipi.ro.01' }
  ao-1.1: { read: analog 1,  dut: 'PLC:1.unipi.ao.01', tolerance: 0.1 }
  ai-1.1: { drive: analog 1, dut: 'PLC:1.unipi.ai.01', tolerance: 0.1 }

loops:                              # both ends on one device
  - { from: 'PLC:2.unipi.ao.02', to: 'PLC:2.unipi.ai.03', tolerance: 0.1 }

unwired: ['PLC:1.unipi.di.01', 'PLC:1.unipi.di.03']

calibration:
  analog-in-1: { gain: 1.0, offset: 0.0 }
```

The repository has `tests/e2e/rig/rig.example.yaml` with placeholder addresses. The real file is `/etc/kapsle-rig/rig.yaml` on the host.

## 2. Interface

```ts
interface Rig {
  drive(link: string, value: boolean | number): Promise<void>
  read(link: string): Promise<boolean | number>
  power(target: string, on: boolean): Promise<void>      // names of `power:`
  selfCheck(): Promise<SelfCheck>                        // §3
  reset(): Promise<void>                                 // all relays off, analog output 0
}
```

Under it is one small interface, so Tier 1 tests the library with a fake:

```ts
interface HostIo {
  relay(n: number, on: boolean): Promise<void>
  input(n: number): Promise<boolean>
  analogIn(n: number): Promise<number>     // volts
  analogOut(n: number, volts: number): Promise<void>
}
```

The Unipi 1.1 has no Unipi kernel module. Its parts are standard chips:

| Part | Reached by |
|---|---|
| relays | MCP23008 on I²C, address `0x20`; relay 1 is GP7, relay 8 is GP0 |
| inputs I01–I12 | GPIO 4, 17, 27, 23, 22, 24, 11, 7, 8, 9, 25, 10; pull-up on |
| analog inputs | MCP3422 on I²C, address `0x68` |
| analog output | PWM on GPIO 18, 400 Hz |

The kernel's own drivers are used (GPIO, IIO, PWM), so no native npm package is needed. [`setup-host.sh`](/scripts/rig/setup-host.sh) turns them on. The relay chip must be loaded without its interrupt line: that is GPIO 4, input I01.

## 3. Self-check

It runs before `kapsle` is installed, and tells a broken rig from a broken `kapsle`.

1. The chips of the host answer.
2. The DUT answers over SSH.
3. Every link works without `kapsle`: the host drives, the DUT's sysfs is read over SSH; and the other way round.

If it fails, the run ends as *rig broken*: no test runs, and no Bug is opened.

## 4. Tests

In `tests/e2e/rig/`, project `e2e-rig`. `tests/e2e/harness/platform-rig.ts` joins `@kapsle/rig`, SSH to the DUT and the WS client of the harness.

```ts
e2e(config, (test) => {
  test('[14 §10] a relay closes its own contact and no other', async () => {
    const { rig, dut } = await platform.getRig()

    await dut.set('PLC:2.unipi.ro.01', true)

    await expect.poll(() => rig.read('ro-2.1')).toBe(true)
    for (const other of ['ro-2.2', 'ro-2.3', 'ro-2.4', 'ro-2.5'])
      expect(await rig.read(other)).toBe(false)
  })
})
```

- One file at a time, in order of the name. `rig01` installs; without it nothing else runs.
- Every file starts with `rig.reset()`, and with the base configuration unless it brings its own.
- A failed file runs once more. The result says *always* or *sometimes*. The run stays failed.
- No assertion on exact timing. A limit is a generous upper bound.

First cases:

| File | Shows |
|---|---|
| `rig01-install` | the packages install, autogen finds the board, the WS API answers |
| `rig02-di` | each driven input changes alone; unwired inputs stay 0 |
| `rig03-ro-do` | each output switches its own wire |
| `rig04-analog` | 0, 2.5, 5 and 9 V, both directions and the loops |
| `rig05-xs51` | relays and loops of the xS51 |
| `rig06-extension-lost` | xS51 power off → in `$unreachable`, xG18 goes on; power on → back without a restart |
| `rig07-xg18` | both temperatures plausible and fresh |
| `rig08-onewire` | discover and adopt; sensor B lost → A goes on; B returns |
| `rig09-dali` | commissioning from zero finds exactly three gears; each takes a level and reads it back; the two whites dim as one group; bus supply off → `$health` says so, on → back |
| `rig10-power-cut` | power off during a KV write → the DUT starts again, the store is readable |

A case is written in the Task that delivers the driver it needs ([`06-Pipeline`](../basics/06-Pipeline.md) §2).
