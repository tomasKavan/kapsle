# Unipi device

A simulated unit is built from the vendor maps in [`modbus-reg-map`](../../modbus-reg-map/README.md), never from our hardware definitions. A wrong address in a definition then fails a test.

## 1. Maps

| `map` | Files | Address column |
|---|---|---|
| `patron/<Model>` | `Registers` and `Coils`, `section-N` | `Via Unit N` |
| `extensions/Extension_<Model>` | `Registers` and `Coils`, `group-1` | `Via Unit 1` |
| `accessories/Accessory_IAQ` | `InputRegisters` and `Registers` | `Via Unit N` |

`Registers` are holding registers. `Via Unit 0` is not used: the unit-0 aggregate is not served.

One section is one unit:

```ts
units: [
  { id: 1, map: 'patron/Patron_M527', section: 1 },
  { id: 2, map: 'patron/Patron_M527', section: 2 },   // names: 'Digital Input 2.1' …
]
```

## 2. Names and values

A name is the map's `Content` column.

| Map row | `set` / `get` |
|---|---|
| coil, or a register row with `Start Bit Nr.` | `boolean` |
| `Word`, or `MixedBits` without a start bit | `number`, 16 bit; `set` takes −32768…65535, `get` returns 0…65535 |
| `DWord` | `number`, two registers, low word first |
| `Real` | `number`, float32, two registers, low word first |
| `Reserved - Do Not Use` | no name; reads 0, writes are ignored |

- Values are raw, not scaled: `set('Temperature CH1', 2150)` is 21.5 °C on an xG18. A test asserts the physical value, so a wrong scale in a definition fails.
- A coil and a register bit with the same name are one bit.
- `User Programmable LED x.y` (coil) and `User LED x.y` (register) are also one bit. Both names work.

## 3. Behaviour

| Item | Value at start, and reaction |
|---|---|
| `Firmware Version` | `0x0600` |
| `Number of I/Os` | counted from the map: DIs in bits 0–7, DOs and relays in bits 8–15 |
| `Number of peripherals` | RS485 lines 0 (bits 0–3), AOs (4–7) and AIs (8–15) counted from the map |
| `Hardware ID`, `PCB Serial Number`, all others | 0 |
| `Counter of Digital Input x.y` | +1 when `set` changes the input from `false` to `true` |
| save and reset coils | accepted and logged in `requests`, nothing else |

A test can `set` any of them, also before kapsle connects.

The IAQ map has no identification registers (1000–1009), so reading them answers `illegal-data-address`.

## 4. Tests

**Tier 1.**

- Loader against a small handwritten CSV fixture: addresses, bits, `DWord` and `Real` word order, names, sections.
- Every map of a supported model loads. No two names share a bit, except the pairs in §2.
- `Number of I/Os` and `Number of peripherals` of one Patron match handwritten values.
