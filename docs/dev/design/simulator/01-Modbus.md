# Modbus simulator

Modbus slaves for Tier 2 tests. Which registers a unit has: [03](03-Unipi-device.md).

## 1. API

```ts
startSim(opts: {
  transport: 'tcp' | 'serial'
  units: readonly { id: number; map: string; section?: number }[]   // section: default 1
}): Promise<Sim>

interface Sim {                                  // one line; two lines are two sims
  readonly endpoint: Endpoint
  unit(id: number): SimUnit
  addUnit(id: number, memory: SimMemory): void   // §1.1
  readonly requests: readonly { unit: number; fn: number; address: number; count: number }[]
  close(): Promise<void>
}

type Endpoint = { kind: 'tcp'; host: string; port: number } | { kind: 'serial'; path: string }

interface SimUnit {
  set(name: string, value: number | boolean): void     // names and values: 03 §2
  get(name: string): number | boolean
  onWrite(cb: (name: string, value: number | boolean) => void): void   // react to a master's write
  fault(kind: FaultKind, opts?: FaultOpts): void       // §5
  gone(): void                                         // answers nothing until back()
  back(): void
}
```

```ts
const sim = await startSim({ transport: 'tcp', units: [{ id: 1, map: 'patron/Patron_S107' }] })

sim.unit(1).set('Digital Input 1.3', true)                  // change the world
expect(sim.unit(1).get('Digital Output 1.1')).toBe(false)   // check what kapsle wrote
sim.unit(1).fault('late-response', { ms: 800 })
```

### 1.1. A unit from a memory

For the `modbus-kit` contract ([11 §9.1](../kapsle/11-Modbus-driver.md#91-fakes)), whose cases choose the addresses. A simulated device is always a `map`: its addresses come from the vendor.

```ts
interface SimMemory {                                      // address → first value
  coils?: Readonly<Record<number, boolean>>
  discreteInputs?: Readonly<Record<number, boolean>>
  holdingRegisters?: Readonly<Record<number, number>>      // 0…65535
  inputRegisters?: Readonly<Record<number, number>>
}
```

```ts
const sim = await startSim({ transport: 'tcp', units: [] })
sim.addUnit(1, { discreteInputs: { 0: true }, holdingRegisters: { 0: 10, 65535: 11 } })
// FC2 at 0 → true · FC3 at 1 → illegal-data-address · FC1 → illegal-function
sim.unit(1).gone()
```

- It is served from the next request on, by the rules of §3–§5. A space left out is one the unit does not have.
- It has no names: `set` and `get` throw as for any unknown name, and `onWrite` never calls back.
- `addUnit` throws when the sim already serves the id, or when the id (0–255), an address or a value is out of range.

## 2. Transports

| `transport` | Endpoint |
|---|---|
| `tcp` | Modbus TCP on `127.0.0.1`, a free port |
| `serial` | Modbus RTU; one end of a virtual serial pair made by `socat` |

Without `socat`, `startSim` fails with an error that says so. Serial tests are never skipped silently.

## 3. Slave behaviour

| Space | Function codes |
|---|---|
| coils | 1, 5, 15 |
| discrete inputs | 2; no vendor map has this space |
| holding registers | 3, 6, 16 |
| input registers | 4 |

| Request | Answer |
|---|---|
| another function code, or a space the unit does not have | exception `illegal-function` |
| any address the unit does not have, also inside a longer block | exception `illegal-data-address` |
| write to a read-only item | exception `illegal-data-address` |
| a unit id the sim does not serve | nothing |

A refused request changes nothing. A write to unit 0 (broadcast) is ignored, also when the sim serves unit 0; a read of a served unit 0 is answered.

## 4. Fixed rules

- Requests are answered as they arrive. A delayed reply does not hold the others.
- A reply is built when its request arrives. A late reply carries the old values.

## 5. Faults

```ts
type FaultKind = 'exception' | 'timeout' | 'late-response' | 'truncated'
               | 'bad-crc' | 'wrong-unit' | 'garbage' | 'disconnect'

interface FaultOpts {
  times?: number     // next matching requests; default 1
  address?: number   // only requests that touch it; default any
  ms?: number        // late-response: delay; disconnect: how long the line stays down
  code?: number      // exception: Modbus exception code
}
```

| Kind | On the line |
|---|---|
| `exception` | an exception reply with `code` |
| `timeout` | no reply |
| `late-response` | the reply, `ms` later |
| `truncated` | only the first bytes of the reply |
| `bad-crc` | a reply with a wrong CRC; serial only, throws on TCP |
| `wrong-unit` | a reply with another unit id |
| `garbage` | random bytes instead of the reply |
| `disconnect` | the line drops instead of a reply, and comes back after `ms` |

A write is applied before any fault except `exception`: the reply is what gets lost.

## 6. Raw line

No Modbus, only bytes. For the `line-kit` contract ([13 §7](../kapsle/13-Line-kit.md#7-testing)).

```ts
startRawLine(opts: { transport: 'tcp' | 'serial' }): Promise<RawLine>

interface RawLine {
  readonly endpoint: Endpoint
  send(bytes: Uint8Array): void
  readonly received: Uint8Array     // everything the code under test wrote
  drop(): Promise<void>             // the line goes; opening it fails
  restore(): Promise<void>          // it comes back at the same endpoint
  close(): Promise<void>
}
```

## 7. Tests

**Tier 1.** The simulator itself. No sockets, no `socat`: bytes in, bytes out.

- CRC and MBAP framing against the examples in the Modbus specification.
- Each function code, and each row of the §3 request table.
- Each fault at frame level.
- A unit from a memory (§1.1): each space, addresses 0 and 65535, each reason to throw, a fault and `gone()`.
- Map loading: [03 §4](03-Unipi-device.md#4-tests).

**Tier 2/3.** Cases of the code under test, run over the simulator.

- The contract suites of `modbus-kit` and `line-kit`.
- One test per fault kind against `modbus-kit` ([basics/03 §1.2.2](../basics/03-Testing.md#122-simulator-testing-transport)).
- Stale frame: `late-response` longer than the timeout, then the same request again. The old reply is rejected.
