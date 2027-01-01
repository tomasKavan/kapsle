# Library and tests

`@kapsle/rig` ([`/packages/rig`](/packages/rig/README.md)) drives the wires and the power. It is a library in the test process; there is no service. It imports nothing of ours.

## 1. `rig.yaml`

It holds every wire of [`01-Hardware`](01-Hardware.md) §2, with the names printed on the rig (01 §1.1).

```yaml
duts:
  MC.02:
    host: 192.0.2.2
    ssh: root
    ws: 8401
    sysfs: /run/unipi-plc/by-sys
    parts: [IE.02, IE.03]           # switched off together with it
    line: /dev/ttyNS0               # MC.02.MB.11
  MC.03: { host: 192.0.2.3, ssh: root, ws: 8401, sysfs: /run/unipi-plc/by-sys, parts: [] }

cuts:                               # part: the contact it is fed through
  MC.02: MC.01.RO.08.NC
  IE.03: IE.01.RO.01.NC
  TH.02: MC.01.RO.03.NC
  PS.04: MC.01.RO.05.NC

dali:                               # which controller has the bus
  DL.01: MC.01.RO.04.NC
  DL.04: MC.01.RO.04.NO

wires:                              # host ↔ DUT
  - { from: MC.01.RO.01.NO, to: MC.02.DI.12 }
  - { from: MC.01.RO.01.NC, to: MC.03.DI.12 }
  - { from: MC.02.RO.21, to: MC.01.DI.01 }
  - { from: MC.03.RO.21, to: MC.01.DI.01 }
  - { from: MC.02.DO.11, to: MC.01.DI.08, invert: true }
  - { from: MC.01.AO.01, to: MC.02.AI.11, tolerance: 0.1 }

loops:                              # both ends on one DUT
  - { from: IE.03.RO.01, to: IE.03.DI.12 }
  - { from: MC.02.AO.21, to: MC.02.AI.22, tolerance: 0.1 }

calibration:
  MC.01.AI.01: { gain: 1.0, offset: 0.0 }
```

- `NO` and `NC` say how the relay moves the input; `invert` is only for a digital output.
- An input of a DUT that is in no wire and no loop must read 0.
- Checked at the start: each name has the form of 01 §1.1, each end is used once, except a host input that one output of each DUT shares and a host output that feeds more than one input.

The repository has `tests/e2e/rig/rig.example.yaml` with placeholder addresses. The real file is `/etc/kapsle-rig/rig.yaml` on the host.

### 1.1. Names in `kapsle`

The harness, not the library, turns a name into an address: `at('MC.02.RO.21')`.

| Name | Address | Rule |
|---|---|---|
| `MC.02.RO.21` | `PLC:2.unipi.ro.01` | section, then channel |
| `MC.03.DI.216` | `PLC:2.unipi.di.16` | |
| `IE.03.RO.13` | `EXT:3.unipi.ro.13` | the number of the component is the unit |
| `IE.04.1W.07` | `EXT:4.sensor.temp.07` | |
| `IA.01` | `AIR:1` | a second `modbus-io` instance, for `MC.02.MB.13` |

## 2. Interface

```ts
type Name = string                                       // 'MC.02.RO.21'
type DutName = 'MC.02' | 'MC.03'

interface Rig {
  use(dut: DutName): Promise<void>                       // only this DUT has power
  ends(signal: 'DI' | 'RO' | 'DO' | 'AI' | 'AO', of?: Name): readonly Name[]   // wired to the host; of the DUT in use, or of one extension
  loops(): readonly { from: Name; to: Name }[]           // of the DUT in use
  drive(input: Name, value: boolean | number): Promise<void>        // 'MC.03.DI.12': the library knows that it is the NC side
  read(output: Name): Promise<boolean | number>
  power(part: Name, on: boolean): Promise<void>          // names of `cuts:`
  dali(controller: 'DL.01' | 'DL.04'): Promise<void>
  selfCheck(): Promise<SelfCheck>                        // §3, both DUTs
  reset(): Promise<void>                                 // relays off, analog output 0
}
```

`use()` shuts the other DUT down over SSH and waits at most 60 s. Then it cuts its power and the power of its `parts`, so none of their relays holds a shared host input. Then it powers the wanted DUT with its `parts` and waits for SSH. `drive()` and `read()` refuse a name of the other DUT. `reset()` keeps the cuts that `use()` made; with no DUT in use everything gets power.

Under it is one small interface, so Tier 1 tests the library with a fake:

```ts
interface HostIo {                                       // names of MC.01, IE.01 and IE.05
  relay(name: Name, on: boolean): Promise<void>
  input(name: Name): Promise<boolean>
  analogIn(name: Name): Promise<number>                  // volts
  analogOut(name: Name, volts: number): Promise<void>
}
```

The Unipi 1.1 has no Unipi kernel module. Its parts are standard chips:

| Part | Reached by |
|---|---|
| `MC.01.RO.01`–`.08` | MCP23008 on I²C, address `0x20`; relay 1 is GP7, relay 8 is GP0 |
| `IE.01.RO.01`–`.08`, `IE.05.RO.01`–`.08` | MCP23008 on I²C, addresses `0x21` and `0x25`; the same order |
| `MC.01.DI.01`–`.12` | GPIO 4, 17, 27, 23, 22, 24, 11, 7, 8, 9, 25, 10; pull-up on |
| `MC.01.AI.01`, `.02` | MCP3422 on I²C, address `0x68` |
| `MC.01.AO.01` | PWM on GPIO 18, 400 Hz |

The kernel's own drivers are used (GPIO, IIO, PWM), so no native npm package is needed. [`setup-host.sh`](/scripts/rig/setup-host.sh) turns them on. The relay chips must be loaded without their interrupt line: that is GPIO 4, input `MC.01.DI.01`.

`io.sh` moves the same parts by hand and takes the same names:

```bash
sudo ./io.sh relay IE.01.RO.05 on
sudo ./io.sh inputs                 # MC.01.DI.01 … MC.01.DI.12
```

## 3. Self-check

It tells a broken rig from a broken `kapsle`, so it works without `kapsle`.

1. The chips of the host answer: three relay chips, the analog chip.
2. For each DUT, after `use()`: it answers over SSH. The service `kapsle` of an earlier run, if there is one, is stopped: it would hold the lines and write the outputs.
3. Every wire and every loop of this DUT works: one end is switched, the other end is read. Then the outputs go back to 0.

The host moves its own ends (§2). The ends on the side of the DUT are moved over SSH:

| End | Moved by |
|---|---|
| MC.02, MC.03 | the kernel's files, §3.1 |
| IE.02, IE.03 | `mbpoll` on MC.02, §3.2 |

The host still speaks no Modbus: `mbpoll` is a Debian package that runs on the DUT and shares no code with `kapsle`. `setup-dut.sh` installs it.

A failure names the wire: `MC.02.RO.22 → MC.01.DI.02: stays 0`. Then the run ends as *rig broken*: no test runs, and no Bug is opened.

### 3.1. Files of a controller

Below `sysfs` of `rig.yaml` ([vendor page](https://kb.unipi.technology/en:sw:02-apis:04-sysfs)):

| Signal | File | Value | Mode, set first |
|---|---|---|---|
| `DI.21` | `DI2.01/value` | 0, 1, read only | |
| `DO.11` | `DO1.01/value` | 0, 1 | |
| `RO.21` | `RO2.01/value` | 0, 1 | |
| `AI.11` | `AI1.1/in_voltage_input` | mV, read only | `mode_voltage_current` = 0 |
| `AI.21` | `AI2.1/in_voltage_input` | mV, read only | `mode` = 1 |
| `AO.11` | `AO1.1/out_voltage_input` | mV, write only | `mode_voltage_current_resistance` = 0 |
| `AO.21` | `AO2.1/out_voltage_input` | mV, write only | |

The vendor writes a digital channel as `DI1.01` and as `DI1.1`. The library takes the one that exists.

### 3.2. Registers of an extension

`n` is the channel; addresses start at 0.

| Signal | IE.02, xS51 | IE.03, xS11 |
|---|---|---|
| `RO`, write | coil `n - 1` | coil `n - 1` |
| `DI`, read | coil `n + 4` | coil `n + 12` |
| `AO`, write | holding `n + 1`, 0–4000 for 0–10 V | |
| `AI`, read | holding `2n + 4`, float in volts; its mode, holding `n + 1018`, is set to 1 first | |

```bash
# on MC.02: IE.03.RO.05 on, then read IE.03.DI.01
mbpoll -m rtu -b 19200 -P even -a 3 -0 -1 -t 0 -r 4 /dev/ttyNS0 1
mbpoll -m rtu -b 19200 -P even -a 3 -0 -1 -t 0 -r 13 /dev/ttyNS0
```

## 4. Tests

In `tests/e2e/rig/`, project `e2e-rig`. `tests/e2e/harness/platform-rig.ts` joins `@kapsle/rig`, SSH to the DUT and the WS client of the harness.

```ts
e2e(config, (test) => {
  test('[14 §10] a relay closes its own contact and no other', async () => {
    const { rig, dut, at } = await platform.getRig()
    const relays = rig.ends('RO')                        // MC.02.RO.21, MC.02.RO.22, …

    for (const relay of relays) {
      await dut.set(at(relay), true)
      await expect.poll(() => rig.read(relay)).toBe(true)
      for (const other of relays.filter((r) => r !== relay))
        expect(await rig.read(other)).toBe(false)
      await dut.set(at(relay), false)
    }
  })
})
```

- One DUT at a time: `use('MC.02')` and all its files, then `use('MC.03')` and all its files.

  | DUT | Files |
  |---|---|
  | MC.02 | all |
  | MC.03 | `rig01`–`rig04`, `rig10` |

- One file at a time, in order of the name. `rig01` installs; without it nothing else runs on this DUT.
- Every file starts with `rig.reset()`, and with the base configuration unless it brings its own.
- A failed file runs once more. The result says *always* or *sometimes*. The run stays failed.
- No assertion on exact timing. A limit is a generous upper bound.

### 4.1. Drivers

| File | Shows |
|---|---|
| `rig01-install` | the packages install, autogen finds the board, the WS API answers |
| `rig02-di` | each driven input changes alone; unwired inputs stay 0 |
| `rig03-ro-do` | each output switches its own wire; each loop of a controller closes |
| `rig04-analog` | 0, 2.5, 5 and 9 V, every analog wire and loop of the DUT |
| `rig05-extensions` | inputs, relays and loops of IE.02 and IE.03 |
| `rig06-extension-lost` | IE.02 power off → in `$unreachable`; IE.03 and IE.04 on the same line and IA.01 on the other line go on; power on → back without a restart. The same with IE.03 |
| `rig07-sensors` | TH.03–TH.05 at the channels 1, 3 and 7, plausible and fresh, the other five channels without a sensor; every value of IA.01 plausible |
| `rig08-onewire` | `owserver` runs with `/etc/kapsle/owserver.conf` and listens on localhost only; discover and adopt; TH.02 lost → TH.01 goes on; TH.02 returns |
| `rig09-dali` | once with DL.01 over RS232, once with DL.04 over TCP: commissioning from zero finds exactly three gears; each takes a level and reads it back; the two whites dim as one group; bus supply off → `$health` says so, on → back |
| `rig10-power-cut` | power off during a KV write → the DUT starts again, the store is readable |

### 4.2. Product

`kapsle` as a user meets it. The host is the client; there is no browser on the rig.

| File | Shows |
|---|---|
| `rig11-first-setup` | fresh install, no config → `/setup` → WS API → the first admin logs in; without a login the calls that need one are refused |
| `rig12-config` | a config change applies; a wrong one is refused and changes nothing; both states survive a reboot |
| `rig13-plugin` | a plugin installs from a file and from npm, works after the restart, and rolls back |
| `rig14-upgrade` | the last release, or the last prerelease when there is none, with config, KV data and an adopted sensor → the new packages keep all of it |
| `rig15-baseline` | §4.3 |

`rig11` and `rig14` clean the DUT first and bring their own install.

### 4.3. Baseline

`rig15` measures on MC.02 with the base configuration: IE.02–IE.04, IA.01, 1-Wire and DALI, ten WS clients that subscribe to everything.

| Value | How |
|---|---|
| CPU, idle | average of 5 minutes with no change on any input, all `kapsle` processes |
| memory | sum of the same processes at the end of these 5 minutes |
| scan interval | the real interval of the `fast` rate, median and p99 |
| input → event | host relay on → event at a client, 200 times, median and p99. It holds the relay's own delay, so it is only compared with itself |
| WS call | a `GET` of a cached value, 1000 times, p99 |
| start | power on → the WS API answers |

```jsonc
// tests/e2e/rig/baseline.json
{ "idleCpuPct": { "value": 6.0, "worse": 1.25 } }     // fails above value × worse
```

- The maintainer commits the values from a green run. With no value the case only reports, and is green.
- A better value does not change the file by itself. A worse one is accepted only by a PR that says why.

### 4.4. Soak

`soak`, a suite of its own on MC.02: 22 hours, one hour as a repeated round. It stays below 24 hours, the longest life of a job token.

- Each round: inputs and outputs toggle, IE.02 and TH.02 are lost and return, the DALI bus loses its supply, clients connect and leave, one client stops reading.
- It ends green when no process restarted by itself, every value is right after each fault, and the memory after the last round is at most 10 % above the memory after the second.

### 4.5. By hand

What only a person can see. The maintainer does it before a release and notes the result in the release's Phase issue.

- [ ] Inspector on a desktop and on an iPhone: log in, dark and light mode
- [ ] switch a relay in the Inspector and hear it; its state follows in the second client
- [ ] dim the bulb and both whites; change the colour from warm to cold; no flicker
- [ ] find a lost IE.02 in the Inspector without reading a log
- [ ] install on a clean controller with the user docs only

### 4.6. New cases

A case is written in the Task that delivers what it needs ([`06-Pipeline`](../basics/06-Pipeline.md) §2). When a case of this section is already the work of another Feature, the Task only names it.
