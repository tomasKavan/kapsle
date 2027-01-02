# Hardware

## 1. Machines

### 1.1. Names

Every component and every wire end has a name. It is printed on the rig. The library, the scripts, the tests and the reports use the same one.

```text
AA.XX.BB.YY.CC      MC.01.RO.08.NC = controller 01, relay output 08, normally closed contact
```

| Part | Values |
|---|---|
| `AA` component | `MC` controller · `IE` I/O extender · `DL` DALI device · `SW` Ethernet switch · `IA` air quality sensor · `TH` temperature sensor · `PS` power source |
| `XX` | number of the component |
| `BB` signal, bus or power | `RO` `DO` `DI` `AI` `AO` · `DB` DALI bus · `MB` Modbus RTU · `SL` serial line (RS232) · `1W` 1-Wire · `5VDC` `24VDC` |
| `YY` | number at the component |
| `CC` optional | `NO` `NC` `COM` of a relay · `V+` `V-` of a power source |

`YY` follows the print on the device:

| Component | Rule | Example |
|---|---|---|
| has sections: MC.02, MC.03 | section, then channel | RO 2.1 is `RO.21`, RO 2.14 is `RO.214` |
| all others | two digits | `IE.03.RO.13` is relay 13 |

The 1-Wire port of a controller has no section in its print: `MC.02.1W.01`.

The number of a component is also its address:

| Address | Components |
|---|---|
| Modbus unit | IA.01 = 1, IE.02 = 2, IE.03 = 3, IE.04 = 4 |
| I²C, `0x20` + number | IE.01 = `0x21`, IE.05 = `0x25` |
| last number of the IP address | MC.01 = 1, MC.02 = 2, MC.03 = 3, DL.04 = 4 |

### 1.2. Controllers

| | MC.01, host | MC.02, DUT 1 | MC.03, DUT 2 |
|---|---|---|---|
| Hardware | Raspberry Pi 4 (2 GB) + Unipi 1.1 | Patron M527 | Neuron L203 |
| OS | 64-bit Raspberry Pi OS | Unipi Base OS, Debian 12 or 13 | Unipi Base OS, Debian 12 or 13 |
| I/O | 8 RO, 12 DI, 2 AI, 1 AO | 8 DI, 4 DO, 5 RO, 5 AI, 5 AO | 36 DI, 4 DO, 28 RO, 1 AI, 1 AO |
| Network | built-in Ethernet: uplink · USB-Ethernet adapter: SW.01 | SW.01 | SW.01 |
| Runs | GitHub runner, the tests | `kapsle`, `kapsle-unipi` | `kapsle`, `kapsle-unipi` |
| Holds | SSH key of the DUTs | nothing secret | nothing secret |

Inputs I13 and I14 of the Unipi 1.1 cannot be used with a Raspberry Pi 4.

### 1.3. Other components

| Name | Device | Connected to |
|---|---|---|
| IE.01 | Unipi EMO-R8, 8 relays | I²C of MC.01 |
| IE.05 | Unipi EMO-R8, 8 relays, spare | I²C of MC.01 |
| IE.02 | Unipi xS51 | `MC.02.MB.11` |
| IE.03 | Unipi xS11 | `MC.02.MB.11` |
| IE.04 | Unipi xG18 | `MC.02.MB.11` |
| TH.03, TH.04, TH.05 | DS18B20 | `IE.04.1W.01`, `.03`, `.07` |
| IA.01 | Unipi IAQ RW-THC | `MC.02.MB.13` |
| TH.01, TH.02 | Unipi 1W-T-1B | `MC.02.1W.01` |
| DL.01 | Foxtron DALI232 | `MC.02.SL.12` |
| DL.04 | Foxtron DALI2net, its first bus | SW.01 |
| DL.02 | Sunricher SR-2304DIN with a CCT strip | DALI bus |
| DL.03 | Foxtron DALIdimm with a 230 V LED bulb | DALI bus |
| SW.01 | Teltonika TSW110, unmanaged | |

MC.03 has nothing on its buses.

## 2. Wiring

The tables list every wire. The drawings show the same.

### 2.1. Power

![Power and buses](wiring-power-and-buses.svg)

| Source | Device | Feeds |
|---|---|---|
| PS.01 | Mean Well HDR-60-24, 2.5 A | `24VDC`: MC.02, MC.03, IE.02, IE.03, IE.04, IA.01, DL.02, DL.04, SW.01; the relay contacts of §2.3; the resistors of the digital outputs |
| PS.03 | Mean Well HDR-60-5, 6.5 A | `5VDC`: MC.01 with its Raspberry Pi, IE.01, IE.05, DL.01 |
| PS.04 | Foxtron DALIpwr | the DALI bus |

- Each voltage has its own row of terminal blocks, joined by a jumper bar. A cut relay (§2.2) takes its voltage from the bar; its return wire has a block of its own.
- One 0 V bar serves PS.01 and PS.03. It is connected to protective earth. **The DALI bus is not connected to it.**
- There are no fuses. An HDR limits its output at 105–160 % of the rated power and comes back by itself. So a short takes down everything on that voltage, and a wire must carry the limit: about 4 A on 24 V, 10 A on 5 V.
- The 230 V side has one 2 A breaker.
- PS.03 is set to 5.1 V, measured at the terminal blocks: the Raspberry Pi 4 and DL.01 need 5 V at their end of the wire.
- DL.01 gets 5 V at pin 4 of its serial connector and 0 V at pin 5. The port of the M527 has no DTR, which would feed it otherwise.

### 2.2. Cuts and switches

With all relays off, everything is powered and connected, also while the host reboots.

| Relay contact | Relay on |
|---|---|
| `MC.01.RO.08.NC` | MC.02 has no power |
| `MC.01.RO.07.NC` | MC.03 has no power |
| `MC.01.RO.06.NC` | IE.02 has no power |
| `IE.01.RO.01.NC` | IE.03 has no power |
| `MC.01.RO.05.NC` | the DALI bus has no supply (PS.04) |
| `MC.01.RO.03.NC` | TH.02 has no data wire |
| `MC.01.RO.04` | the DALI bus moves from DL.01 (`NC`) to DL.04 (`NO`) |

### 2.3. Signals

![Signals](wiring-signals.svg)

**The host drives.** `COM` is on 24 V. One relay serves both DUTs: with the relay off, the input of MC.03 reads 1.

| Relay | `NO` | `NC` |
|---|---|---|
| `MC.01.RO.01` | `MC.02.DI.12` | `MC.03.DI.12` |
| `MC.01.RO.02` | `MC.02.DI.14` | `MC.03.DI.14` |
| `IE.01.RO.05` | `MC.02.DI.21` | `MC.03.DI.21` |
| `IE.01.RO.06` | `MC.02.DI.23` | `MC.03.DI.23` |
| `IE.01.RO.07` | `IE.03.DI.01` | `MC.03.DI.216` |
| `IE.01.RO.08` | `IE.03.DI.02` | `MC.03.DI.316` |
| `IE.01.RO.03` | `IE.02.DI.03` | |
| `IE.01.RO.04` | `IE.02.DI.04` | |

**The host watches.** The two outputs of a row are parallel, so only the DUT under test has power ([`02-Library`](02-Library.md) §2).

| Input | DUT 1 | DUT 2 |
|---|---|---|
| `MC.01.DI.01` | `MC.02.RO.21` | `MC.03.RO.21` |
| `MC.01.DI.02` | `MC.02.RO.22` | `MC.03.RO.22` |
| `MC.01.DI.03` | `MC.02.RO.23` | `MC.03.RO.23` |
| `MC.01.DI.04` | `IE.02.RO.01` | `MC.03.RO.214` |
| `MC.01.DI.05` | `IE.02.RO.05` | `MC.03.RO.32` |
| `MC.01.DI.06` | `IE.03.RO.05` | `MC.03.RO.38` |
| `MC.01.DI.07` | `IE.03.RO.13` | `MC.03.RO.313` |
| `MC.01.DI.08` | `MC.02.DO.11`, inverted | |
| `MC.01.DI.09` | `MC.02.DO.12`, inverted | |
| `MC.01.DI.10` | | `MC.03.DO.11`, inverted |

**Analog**, 0–10 V, always with its ground wire.

| From | To |
|---|---|
| `MC.01.AO.01` | `MC.02.AI.11` and `MC.02.AI.21` |
| `MC.02.AO.11` | `MC.01.AI.01` |
| `IE.02.AO.01` | `MC.01.AI.02` |

**Self-loops**, both ends on one DUT or its extension. A digital one goes from a relay, with `COM` on 24 V.

| DUT | Digital | Analog |
|---|---|---|
| MC.02 | `MC.02.RO.24` → `MC.02.DI.22` | `MC.02.AO.21` → `MC.02.AI.22` |
| | `MC.02.RO.25` → `MC.02.DI.24` | `MC.02.AO.24` → `MC.02.AI.23` |
| | `IE.02.RO.02` → `IE.02.DI.01` | `IE.02.AO.02` → `IE.02.AI.01` |
| | `IE.02.RO.04` → `IE.02.DI.02` | `IE.02.AO.03` → `IE.02.AI.04` |
| | `IE.03.RO.01` → `IE.03.DI.12` | |
| | `IE.03.RO.08` → `IE.03.DI.09` | |
| | `IE.03.RO.09` → `IE.03.DI.05` | |
| MC.03 | `MC.03.RO.27` → `MC.03.DI.38` | `MC.03.AO.11` → `MC.03.AI.11` |
| | `MC.03.RO.28` → `MC.03.DI.39` | |
| | `MC.03.RO.31` → `MC.03.DI.29` | |
| | `MC.03.RO.314` → `MC.03.DI.28` | |

- Channels are crossed, and every input that is in no table stays unwired and must read 0. A wrong channel then shows.
- A loop is the weaker check: one scaling bug in both directions cancels out. In each of the two analog groups of MC.02, and on IE.02, one end is also checked by the host. On MC.03 the analog loop is the only check.
- Free: `MC.01.DI.11`, `MC.01.DI.12`, `IE.01.RO.02`, all of IE.05.

### 2.4. Buses

| Bus | Settings |
|---|---|
| `MC.02.MB.11` | 19200, 8E1: an extension with its address set by switches uses even parity. 120 Ω at both ends of the line |
| `MC.02.MB.13` | the settings of IA.01, which has no switches |
| `MC.02.1W.01` | TH.01 first, then the cut, then TH.02 |
| DALI | PS.04 → `MC.01.RO.05.NC` → DL.02, DL.03 and `MC.01.RO.04.COM` |

| Gear | Load | Supply | DALI addresses |
|---|---|---|---|
| DL.02 | short CCT strip, 24 V: channel 1 warm white, channel 2 cold white | PS.01 | 2, one per white |
| DL.03 | dimmable 230 V LED bulb | mains | 1 |

DL.02 is a plain dimmer (device type 6), not a colour device (type 8). Set to two addresses it is two gears, and the colour temperature is the ratio of their levels. So the driver needs no colour support ([18 §1](../kapsle/18-DALI-driver.md)).

### 2.5. Network

```text
LAN ── built-in Ethernet ── MC.01 ── USB-Ethernet adapter (rig0) ── SW.01 ──┬── MC.02  .2
                            .1          own private /24, static             ├── MC.03  .3
                                                                            └── DL.04  .4
```

- The adapter gets the fixed name `rig0` by its MAC address, so a reboot never swaps the two ports.
- The host routes the DUTs to the internet (NAT). They need it for `apt`, time and plugin installs.
- A DUT reaches neither the LAN nor the host. It runs code under test.
- The DUTs could reach each other, since the switch does not separate them. Only one has power during a test.

```text
# nftables on the host, sketch
forward: iif rig0  ip daddr { 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16 }  drop
         iif rig0  oif eth0                        accept
         iif eth0  oif rig0  established,related   accept
         default                                   drop
input:   iif rig0  established,related             accept
         iif rig0                                  drop
nat:     oif eth0  ip saddr <rig /24>              masquerade
```

The DUTs use a public DNS server, since they cannot reach one in the LAN. IPv6 is off on `rig0`.

### 2.6. Rules

- Rig relays switch 24 V, the 1-Wire data wire and the DALI bus. **Never mains.** Everything on 230 V (PS.01, PS.03, PS.04, DL.03 and its bulb) is in closed boxes made by a certified electrician. DALI wires are not safe to touch: treat them as mains, also outside the boxes.
- 0 V is common to all devices and to the input grounds `P01` and `P02` of MC.01. Its inputs use the external supply: all jumpers moved.
- A digital output only pulls to ground. Each wired one has 2.2 kΩ to 24 V (2 × 1 kΩ + 2 × 100 Ω), and the host reads it inverted.

## 3. Setup

Once, by hand, in this order. The scripts are in [`/scripts/rig`](/scripts/rig); each may run again. `<net>` is the first three numbers of a private /24 that the LAN does not use.

### 3.1. Host

1. Write *Raspberry Pi OS Lite (64-bit)*, Debian 13, with Raspberry Pi Imager. In its settings: host name `rig-host`, your user, SSH with your key.
2. Fit the Unipi 1.1, set the address jumpers of IE.01 and IE.05 and connect both, still without any wire on the terminals. Connect LAN and the USB-Ethernet adapter. Power on.
3. Optional: a USB SSD for the work folder of the runner. Without it the folder is on the microSD card, enough for runs started by hand; use a high-endurance card of 32 GB or more. The SSD takes its power from the same 1.5 A as the Pi (§4). Connect it and give it a partition. **This erases it**; check the name with `lsblk` first.
   ```bash
   sudo mkfs.ext4 -L rigwork /dev/sda1
   ```
4. Run the script, then restart.
   ```bash
   scp scripts/rig/*.sh rig-host.local:
   ssh rig-host.local
   sudo ./setup-host.sh setup <net>        # prints the lines for step 3.2
   sudo reboot
   ```
5. `sudo ./setup-host.sh check`: the part *Host* is ok, except the runner (3.4).
6. Set the analog output with the trimmer of the board: `sudo ./io.sh analog-out 10`, then 10 V on the multimeter.

### 3.2. DUTs

For MC.02, then for MC.03:

1. Write *Unipi Base OS* 13: MC.02 in its service mode, MC.03 on its microSD card. Connect it to the LAN. User `unipi`, password on the label.
2. Run its line that `setup-host.sh` printed:
   ```bash
   scp scripts/rig/setup-dut.sh unipi@<address>:
   ssh unipi@<address>
   sudo ./setup-dut.sh MC.02 <net> '<key>'      # the name gives the address <net>.2
   sudo poweroff
   ```
3. Move its network cable to SW.01 and power it on.
4. On the host, `sudo ./setup-host.sh check`: the part of this DUT is ok; the 1-Wire line of MC.02 needs the sensors.

From now on only the host can log in to a DUT. If that fails, write its system again.

Give DL.04 the fixed address `<net>.4` with the tool of its vendor.

### 3.3. Wires

Everything off while wiring. After each group, power on and test it before the next one.

| Group | Test, on the host |
|---|---|
| cuts (§2.2) | `./io.sh relay MC.01.RO.08 on` switches MC.02 off, `off` on again; the same for each row |
| host → inputs | `./io.sh relay MC.01.RO.01 on`: the LED of DI 1.2 goes on at MC.02 and off at MC.03 |
| outputs → host | `./io.sh inputs`; with the digital outputs off, `MC.01.DI.08`–`.10` read 1 and have at least 7 V |
| analog | `./io.sh analog-in` and `analog-out`, compared with the multimeter |
| self-loops | switch each output, its input follows |
| 1-Wire | `check` finds two sensors; with `./io.sh relay MC.01.RO.03 on` only TH.01 is left |
| RS485 | units and parity as in §1.1 and §2.4; an extension leaves the factory with address 15. On MC.02, `mbpoll` reads each unit ([`02-Library`](02-Library.md) §3.2) |
| DALI | DL.02 set to two addresses; about 16 V on the bus, 0 V with `./io.sh relay MC.01.RO.05 on` |
| 5 V | all relays on, the SSD in use if there is one: at least 4.9 V at MC.01 and 5 V at DL.01, and `vcgencmd get_throttled` prints `0x0` |

The commands need `sudo`. End with `sudo ./io.sh reset`.

### 3.4. Runner

1. Create the private repository `kapsle-rig` ([`03-Runs`](03-Runs.md) §1).
2. `sudo ./setup-host.sh runner`; it asks for the token of the repository.
3. `sudo ./setup-host.sh check`: no line says `FAIL`.

## 4. To check on the hardware

| Question | Why |
|---|---|
| Relay order of the EMO-R8 on its chip | `io.sh` and [`02-Library`](02-Library.md) §2 assume the order of the Unipi 1.1 |
| Voltage at `MC.01.DI.08`–`.10` with the output off, at least 7 V | the input current of the host is not documented; it decides the resistor |
| Is `get_throttled` (§3.3) `0x0`? | the Unipi 1.1 passes at most 1.5 A to the Raspberry Pi. If not, the Pi gets its own 5 V wire over USB-C, and jumper JP1 is removed |
| Current on 24 V with one DUT on and all loads at full level, below 2.5 A | the CCT strip is not in any datasheet sum |
| Does the 2 A breaker hold when all supplies start? | an HDR-60 takes about 60 A for a moment |
| Which channel of the analog chip is AI1; are lit inputs low on the pin | `io.sh` and [`02-Library`](02-Library.md) §2 assume it |
| `owserver` finds the sensors through `w1` | `setup-dut.sh` and `kapsle-unipi` (basics/01 §3.3.2) use it. If not: a direct `device` line, the kernel driver `ds2482` off and the bus number by family |
| On both DUTs, the files of [`02-Library`](02-Library.md) §3.1 exist: `find -L /run/unipi-plc/by-sys -maxdepth 2` | the self-check; the path is `sysfs` in `rig.yaml` |
| `MC.02.MB.11` is `/dev/ttyNS0` | the self-check and the configuration; `line` in `rig.yaml` |
| Channels of DL.02 per address, with two addresses | channel 1 and 2 must not share one |
| Smallest load of DL.03 | one LED bulb may be too little |

## 5. Not covered

- Late, broken or wrong Modbus answers. The simulator covers them. Both RS485 lines of MC.02 are in use, and the host has no RS485.
- Fast pulses on inputs: relays bounce and are slow.
- 1-Wire, RS485 and serial lines of a Neuron.
- DTR of a serial port.
- Any other controller model.
