# Hardware

## 1. Machines

| | Host | DUT |
|---|---|---|
| Hardware | Raspberry Pi 4 (2 GB) + Unipi 1.1 | Patron M527 |
| OS | 64-bit Raspberry Pi OS | Unipi Base OS, Debian 12 or 13 |
| I/O | 8 relays, 12 DI, 2 AI, 1 AO | 8 DI, 4 DO, 5 RO, 5 AI, 5 AO |
| Network | built-in Ethernet: uplink · USB-Ethernet adapter: DUT | Ethernet, to the host only |
| Runs | GitHub runner, the tests | `kapsle`, `kapsle-unipi` |
| Holds | SSH key of the DUT | nothing secret |

On the DUT:

| Port | Device |
|---|---|
| RS485 1.1 | xS51 (unit 1), xG18 (unit 2) with two DS18B20 |
| 1-Wire | DS18B20 A, DS18B20 B |
| RS232 1.2 | Foxtron DALI232 with two DALI ballasts (§2.4) |
| RS485 2.1 | free, kept for a fault-injecting slave (§5) |

## 2. Wiring

### 2.1. Power and buses

![Power and buses](wiring-power-and-buses.svg)

RO1–RO4 use the **normally closed** contact. With all relays off, everything is powered and connected, also while the host reboots.

| Relay | Cuts |
|---|---|
| RO1 | DUT power |
| RO2 | xS51 power |
| RO3 | data wire of 1-Wire sensor B |
| RO4 | DALI bus supply |

### 2.2. Signals

![Signals](wiring-signals.svg)

- Channels are crossed, and some inputs stay unwired and must read 0. A wrong channel then shows.
- One analog output of each DUT section goes to the host. This checks the scale with an independent device. The other analog channels are looped on the DUT itself, where a scaling bug could cancel out.

### 2.3. Rules

- Rig relays switch 24 V, the 1-Wire data wire and the DALI bus. **Never mains.** Everything on 230 V (24 V supply, DALIpwr, DALIdim and its bulb) is in a distribution box made by a certified electrician. DALI wires are not safe to touch: treat them as mains, also outside the box.
- 0 V of the 24 V supply is common to all devices and to the input ground of the host.
- Host inputs use the external supply (jumpers of the Unipi 1.1). The host has its own 5 V supply.
- A DUT digital output only pulls to ground, so it needs a resistor to 24 V, and the host reads it inverted.
- One Mean Well HDR supply, about 100 W, feeds everything on 24 V.
- One fuse per branch: F1 DUT 2 A; F2 xS51, F3 xG18, F4 signals, F5 LED strip 1 A each.

### 2.4. DALI bus

| Ballast | Load | Supply | Addresses |
|---|---|---|---|
| Sunricher SR-2304DIN | short CCT strip, 24 V: channel 1 warm white, channel 2 cold white | 24 V, F5 | 2, one per white |
| Foxtron DALIdim | dimmable 230 V LED bulb | mains | 1 |

A Foxtron DALIpwr feeds the bus, through RO4.

The SR-2304DIN is a plain dimmer (device type 6), not a colour device (type 8). Set to two addresses it is two gears, and the colour temperature is the ratio of their levels. So the driver needs no colour support ([18 §1](../kapsle/18-DALI-driver.md)).

### 2.5. Network

```text
LAN ── built-in Ethernet ── host ── USB-Ethernet adapter (rig0) ── DUT
                            .1        own private /24, static       .2, gateway .1
```

- The adapter gets the fixed name `rig0` by its MAC address, so a reboot never swaps the two ports.
- The host routes the DUT to the internet (NAT). The DUT needs it for `apt`, time and plugin installs.
- The DUT reaches neither the LAN nor the host. It runs code under test.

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

The DUT uses a public DNS server, since it cannot reach one in the LAN. IPv6 is off on `rig0`.

## 3. Setup

Once, by hand, in this order. The scripts are in [`/scripts/rig`](/scripts/rig); each may run again. `<net>` is the first three numbers of a private /24 that the LAN does not use.

### 3.1. Host

1. Write *Raspberry Pi OS Lite (64-bit)*, Debian 13, with Raspberry Pi Imager. In its settings: host name `rig-host`, your user, SSH with your key.
2. Fit the Unipi 1.1, still without any wire on its terminals. Connect LAN, the USB-Ethernet adapter and the USB SSD. Power on.
3. Give the SSD a partition for the runner. **This erases it**; check the name with `lsblk` first.
   ```bash
   sudo mkfs.ext4 -L rigwork /dev/sda1
   ```
4. Run the script, then restart.
   ```bash
   scp scripts/rig/*.sh rig-host.local:
   ssh rig-host.local
   sudo ./setup-host.sh setup <net>        # prints the line for step 3.2
   sudo reboot
   ```
5. `sudo ./setup-host.sh check`: the part *Host* is ok, except the runner (3.4).
6. Set the analog output with the trimmer of the board: `sudo ./io.sh analog-out 10`, then 10 V on the multimeter.

### 3.2. DUT

1. Flash *Unipi Base OS* 13 in the service mode of the controller. Connect it to the LAN. User `unipi`, password on the label.
2. Run the line that `setup-host.sh` printed:
   ```bash
   scp scripts/rig/setup-dut.sh unipi@<address>:
   ssh unipi@<address>
   sudo ./setup-dut.sh <net> '<key>'
   sudo poweroff
   ```
3. Move its network cable to the USB-Ethernet adapter of the host and power it on.
4. On the host, `sudo ./setup-host.sh check`: the part *DUT* is ok; the 1-Wire line needs the sensors.

From now on only the host can log in to the DUT. If that fails, flash it again.

### 3.3. Wires

Everything off while wiring. After each group, power on and test it before the next one.

| Group | Test, on the host |
|---|---|
| RO1–RO4 | `./io.sh relay 1 on` switches the DUT off, `off` on again; 2 does the same with the xS51 |
| RO5–RO8 → DUT inputs | `./io.sh relay 5 on` lights the LED of DI 1.2 |
| DUT and xS51 outputs → I01–I12 | `./io.sh inputs`; with the DOs off I06–I09 read 1 and have at least 5 V |
| analog | `./io.sh analog-in` and `analog-out`, compared with the multimeter |
| 1-Wire | `check` finds two sensors; with `./io.sh relay 3 on` only one is left |
| RS485 | xS51 is unit 1 and xG18 unit 2, same speed; both leave the factory with address 15 |
| DALI | SR-2304DIN set to two addresses; about 16 V on the bus, 0 V with `./io.sh relay 4 on` |

The commands need `sudo`. End with `sudo ./io.sh reset`.

### 3.4. Runner

1. Create the private repository `kapsle-rig` ([`03-Runs`](03-Runs.md) §1).
2. `sudo ./setup-host.sh runner`; it asks for the token of the repository.
3. `sudo ./setup-host.sh check`: everything is ok.

## 4. To check on the hardware

| Question | Why |
|---|---|
| Jumper names and 5 V supply of this Unipi 1.1 revision | the manual differs by revision |
| Voltage at I06–I09 with the DO off, at least 5 V | the input current of the host is not documented; it decides the resistor |
| Which channel of the analog chip is AI1; are lit inputs low on the pin | `io.sh` and [`02-Library`](02-Library.md) §2 assume it |
| `owserver` finds the sensors through `w1` | `setup-dut.sh` and `kapsle-unipi` (basics/01 §3.3.2) use it. If not: a direct `device` line, the kernel driver `ds2482` off and the bus number by family |
| sysfs path on the DUT: `/run/unipi-plc/by-sys/` or `/run/unipi/` | the wiring check ([`02-Library`](02-Library.md) §3) |
| Does RS232 1.2 have DTR? | without it the DALI232 needs its own supply |
| Channels of the SR-2304DIN per address, with two addresses | channel 1 and 2 must not share one |
| Smallest load of the DALIdim | one LED bulb may be too little |
| Which M527 relays share a COM terminal | wiring |

## 5. Not covered

- Late, broken or wrong Modbus answers. The simulator covers them. On the rig they need a slave on the host, over a USB-RS485 adapter to RS485 2.1.
- Fast pulses on inputs: relays bounce and are slow.
- Any other controller model.
