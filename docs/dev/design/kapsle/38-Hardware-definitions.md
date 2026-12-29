# 38 — Hardware definitions

## 1. Scope

`@kapsle/hw-definitions`: the definition file, the loader and its checks. A definition says what a unit has and at which addresses. Binding it to devices is [12](12-Hw-modbus-kit.md).

This file covers the header of every definition and the Modbus body. The 1-Wire body is [16 §4](16-Onewire-driver.md#4-the-chip-catalog).

**Depends on:** `module-sdk` only. It gets `DeviceType`s from the caller and never loads one itself.

## 2. Ids and sources

| Id | Read from |
|---|---|
| `<transport>/<vendor>/<device>` | the `hw-definition` plugin of that id (04 §5.2): in `kapsle`, `@kapsle/unipi` or a vendor's package |
| `custom/<transport>/<vendor>/<device>` | `<config dir>/hw_definitions/custom/<transport>/<vendor>/<device>.yaml` (basics/01 §3.2) |

- An id is looked up in one place only. `custom/…` is never a plugin, any other id is never a file.
- `<transport>` is `modbus` or `onewire`. `<vendor>` and `<device>` match `[a-z0-9][a-z0-9._-]*`, so an id cannot leave its directory.
- There is no merge and no override. To change a shipped definition, copy it under a `custom/` id. A config names no id for a 1-Wire chip: 16 §4 says which definition its family code gets.
- `hw-definitions` owns the `hw-definition` kind. Its guard checks that `file` is a path inside the package (04 §5.1).

## 3. The file

```yaml
schema: 1
id: modbus/unipi/xs11
transport: modbus
vendor: unipi
device: xs11
name: Unipi Extension xS11
handshake: unipi.handshake
identifies: { models: [xS11], minFirmware: 0x0600 }
census: { di: 12, ro: 13, ai: 0, ao: 0 }

blocks:
  - { id: io,       type: holdingReg, start: 0,    count: 3,  rate: fast }
  - { id: counters, type: holdingReg, start: 3,    count: 24, rate: slow }
  - { id: config,   type: holdingReg, start: 1010, count: 12, rate: slow }

groups:
  - { id: di, label: { en: Digital inputs, cs: Digitální vstupy } }
  - { id: ro, label: { en: Relay outputs,  cs: Reléové výstupy } }

features:
  - kind: unipi.di
    count: 12
    group: di
    label: "DI{unit}.{n}"
    value:    { holdingReg: { addr: 0, encoding: bool, bitOffset: 0 }, coil: { addr: 13 } }
    counter:  { holdingReg: { addr: 3, encoding: uint32 } }
    debounce: { holdingReg: { addr: 1010, encoding: uint16 }, scale: 0.1 }   # 100 µs steps → ms
  - kind: unipi.ro
    count: 13
    group: ro
    label: "RO{unit}.{n}"
    value: { holdingReg: { addr: 1, encoding: bool, bitOffset: 0 }, coil: { addr: 0 } }
```

### 3.1. Header

| Key | Required | Meaning |
|---|---|---|
| `schema` | yes | format version, `1` |
| `id` | yes | the id it is loaded by; a different one is rejected |
| `transport` | yes | the transport segment of the id |
| `vendor`, `device`, `name` | yes | what `typeInfo` answers (12 §11.4) |
| `handshake` | Modbus only, yes | a `modbus-handshake` plugin or `none` (12 §10) |
| `identifies` | Modbus: no; 1-Wire: yes | Modbus: `models`, `boardCodes` (two hex digits), `hardwareId`, `minFirmware`; 1-Wire: `familyCode` (two hex digits) |
| `census` | Modbus only, no | channel counts `di`, `do`, `ro`, `ai`, `ao`, read by the handshake |
| `provenance` | no | where the file came from; never read |
| `blocks` | Modbus only, yes | §3.2 |
| `features` | yes | §3.3; 1-Wire: 16 §4 |
| `groups` | Modbus only, no | 12 §4 |

- An unknown key is rejected, at every level except inside `provenance`. A Modbus only key is unknown in a 1-Wire file.
- One file is one definition. `minFirmware` is the lowest firmware it is valid for; the handshake refuses an older board.

### 3.2. Blocks

A block is one read the scan loop repeats (12 §9).

- `type` is `holdingReg`, `inputReg`, `coil` or `discreteInput`.
- `count` is at most 125 registers or 2000 bits.
- `start + count` is at most 65536, the end of the address space (11 §4): `start: 65500, count: 100` is rejected.
- `rate` is a name. The driver gives it a period (14 §8, 15 §10).
- `id`s are unique. Blocks of one `type` do not overlap.

### 3.3. Features

| Key | Required | Meaning |
|---|---|---|
| `kind` | yes | a `device` plugin, `<namespace>.<name>` |
| `count` | yes | channels, at least 1 |
| `group` | no | an id from `groups` |
| `label` or `labels` | no | 12 §4 |
| every other key | — | a field of the `DeviceType`, or a member of its `@` (§4) |

A register shared by all channels, such as a PWM prescaler, is a kind of its own with `count: 1` (12 §3).

### 3.4. Addresses

The address names its register space. It is the address of the first channel, within the unit.

```yaml
holdingReg:    { addr, encoding, bitOffset?, stride?, bitStride? }
inputReg:      { addr, encoding, bitOffset?, stride?, bitStride? }
coil:          { addr, stride? }
discreteInput: { addr, stride? }
```

| `encoding` | Size | Notes |
|---|---|---|
| `bool` | 1 bit | needs `bitOffset` 0–15 |
| `uint8` | 1 register | the low byte; written with the high byte 0 |
| `uint16`, `int16` | 1 register | |
| `uint32`, `float32` | 2 registers | the first register holds the low 16 bits |

Channel `i`, counted from 0:

| Address | Channel `i` is at | Default |
|---|---|---|
| register, not `bool` | register `addr + i × stride` | `stride` = size |
| register, `bool` | bit `bitOffset + i × bitStride`, counted from bit 0 of `addr` | `bitStride` = 1 |
| `coil`, `discreteInput` | `addr + i × stride` | `stride` = 1 |

A stride is at least 1, so two channels never share an address. A bit past 15 goes on in the next register:

```yaml
value: { holdingReg: { addr: 4, encoding: bool, bitOffset: 14 } }    # count: 4
# channels: 4.14, 4.15, 5.0, 5.1
```

This arithmetic exists in one function of the package and nowhere else.

### 3.5. Scale

`scale` belongs to the field, next to its addresses. It is greater than 0, default 1, and not allowed on `bool`.

```
read   value = wire × scale           rounded to the nearest integer when the schema type is an integer
write  wire  = value / scale          rounded to the nearest integer unless the encoding is float32
                                      outside the encoding's range → the write fails
```

The schema's `scaler` (06 §2) applies after this (12 §6).

**Encoding against the schema type.** Without `scale` the two are equal. With `scale` any number encoding may feed any number type:

```yaml
value: { holdingReg: { addr: 0, encoding: int16 }, scale: 0.01 }     # schema float32, °C
```

## 4. Fields and the schema

The keys of a feature follow the `DeviceType` (09 §3.4).

| In the `DeviceType` | In the feature |
|---|---|
| `@` with a struct or union schema | its members, directly in the feature |
| `@` with a primitive schema | `value:` |
| any other field `x` | `x:` |
| a struct member | a nested key |
| a `method` field | `x:` with one `coil` or `holdingReg`; a binder uses it (12 §8) |
| a `polled` member | never written (12 §3) |

```ts
'@':      reading(Values.struct({ value: Values.bool(), counter: Values.uint32() }))   // → value:, counter:
debounce: channel(Values.uint16({ unit: 'ms' }))                                       // → debounce:
```

**Union.** The key is the union's tag. Each option names its `variant`. Members written beside the tag serve every variant; a key with the variant's name overrides them.

```yaml
# acme.output: union('mode', { bool: struct({ value: bool }), pwm: struct({ value: uint16 }) })
mode:
  holdingReg: { addr: 2, encoding: uint16 }
  options:
    - { code: 0, variant: bool }
    - { code: 1, variant: pwm }
value: { coil: { addr: 0 }, holdingReg: { addr: 1, encoding: bool, bitOffset: 0 } }   # bool
pwm:
  value: { holdingReg: { addr: 30, encoding: uint16 } }                               # pwm
```

An option is `code`, `variant`, and optionally `unit`, `range: [min, max]`, `channels` and `conversionTime`. `channels` lists the channels that have the option, counted from 1 within the feature; without it, all of them.

**A union without a tag register.** `fixed` names the one variant the hardware has, in place of the addresses and `options`:

```yaml
- kind: unipi.ao                      # Patron M527, section 2: 0–10 V only
  count: 4
  mode:  { fixed: voltage10 }
  value: { holdingReg: { addr: 2, encoding: uint16 }, scale: 0.0025 }     # 0..4000 → 0..10 V
```

The feature has only the members of this variant, beside the tag or under its name. A key of another variant is rejected.

**A union whose tag follows a value.** The hardware has two variants and no tag register: a number that is not 0 means the second one. `zero` and `nonZero` name them, in place of the addresses and `options`:

```yaml
- kind: unipi.do                      # section 1 of a Patron
  count: 4
  mode:  { zero: bool, nonZero: pwm }                                                  # the duty is 0 → bool, else pwm
  value: { coil: { addr: 0 }, holdingReg: { addr: 1, encoding: bool, bitOffset: 0 } }  # bool
  pwm:
    value: { holdingReg: { addr: 16, encoding: uint16 } }                              # pwm: the duty
```

- The two variants differ. Each has exactly one member, a bool or a number, at an address of its own.
- The member of `nonZero` decides the variant. It is an integer without `scale`, so 0 is 0 in the register too.
- A key of a third variant is rejected.

12 §7 says in which order such a channel is written. For every feature:

- A field declared `optional()` may be left out. Every other field, and every member of a field that is there, is required.
- A key the `DeviceType` does not have is rejected. So are two meanings of one key: a member of `@`, a field, a variant and a feature key (§3.3) never share a name.
- An `array` schema cannot be written in a definition.

**Read and write addresses.** A field is writable when it is a `channel`. The loader picks:

| | Address |
|---|---|
| read | the first of `holdingReg`, `inputReg`, `coil`, `discreteInput` that is present and inside a block |
| write | `coil` when present, else `holdingReg`; never `inputReg` or `discreteInput`, which are rejected on a writable field |

A value needs a read address in a block. All registers of a value are inside one block. A `method` address is only written and needs no block.

A layout this section cannot express, such as one value in two registers that are apart, is not supported.

## 5. Loader

```ts
// @kapsle/hw-definitions
interface LoaderDeps {
  readonly plugins: PluginRegistry;                        // has, resolve, locate (04 §6.2)
  readonly configDir: string;
  readonly readFile: (path: string) => Promise<string>;
}
type Loaded<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly issues: readonly Issue[] };

/** Read one file and check everything that needs no DeviceType. */
function loadDefinition(id: string, deps: LoaderDeps): Promise<Loaded<UnresolvedDefinition>>;

/** Read and check one 1-Wire chip file (16 §4). Nothing is left to resolve. */
function loadChipDefinition(id: string, deps: LoaderDeps): Promise<Loaded<ChipDefinition>>;

/** Check the features against their DeviceTypes and compute every address. `types` is keyed by kind. */
function resolveDefinition(def: UnresolvedDefinition, types: ReadonlyMap<string, DeviceType>): Loaded<ResolvedDefinition>;

/** `words` are the registers of the address, or one 0 | 1 for a coil or a discrete input. */
function decode(address: ResolvedAddress, words: readonly number[]): number | boolean;
/** A bool in a register needs `current`: the other bits are kept. */
function encode(address: ResolvedAddress, value: number | boolean, current?: number): Loaded<readonly number[]>;
```

```ts
type Space = 'holdingReg' | 'inputReg' | 'coil' | 'discreteInput';
type Encoding = 'bool' | 'uint8' | 'uint16' | 'int16' | 'uint32' | 'float32';

interface UnresolvedDefinition {          // the header (§3.1), blocks, groups, features as written
  readonly id: string; readonly transport: 'modbus';
  readonly vendor: string; readonly device: string; readonly name: string;
  readonly handshake: string;             // a plugin name or 'none'
  readonly identifies: Identifies; readonly census?: Census;
  readonly blocks: readonly ResolvedBlock[];
  readonly groups: readonly Group[];
  readonly features: readonly RawFeature[];
}
type ResolvedDefinition = Omit<UnresolvedDefinition, 'features'> & { readonly features: readonly ResolvedFeature[] };

interface ResolvedBlock { readonly id: string; readonly type: Space; readonly start: number; readonly count: number; readonly rate: string }
interface ResolvedFeature { readonly kind: string; readonly group?: string; readonly channels: readonly ResolvedChannel[] }
interface ResolvedChannel {
  readonly nn: number;                    // the tail number (12 §4)
  readonly label?: LocalizedText;         // {n} filled in, {unit} left to the binder
  readonly fields: Readonly<Record<string, ResolvedNode>>;   // keyed by DeviceType field, '@' included
}

type ResolvedValueNode = Extract<ResolvedNode, { type: 'value' }>;
interface ResolvedOption { readonly code: number; readonly variant: string; readonly unit?: string; readonly range?: readonly [number, number]; readonly conversionTime?: string }

type ResolvedNode =
  | { readonly type: 'value';  readonly read: ResolvedAddress; readonly write?: ResolvedAddress }
  | { readonly type: 'struct'; readonly members: Readonly<Record<string, ResolvedNode>> }
  | { readonly type: 'union';  readonly tag: ResolvedValueNode;
      readonly options: readonly ResolvedOption[];           // only those of this channel
      readonly variants: Readonly<Record<string, Readonly<Record<string, ResolvedNode>>>> }
  | { readonly type: 'fixed';  readonly variant: string;     // a union without a tag register (§4)
      readonly members: Readonly<Record<string, ResolvedNode>> }
  | { readonly type: 'derived'; readonly zero: string; readonly nonZero: string;   // a union whose tag follows a value (§4)
      readonly variants: Readonly<Record<string, Readonly<Record<string, ResolvedValueNode>>>> }   // these two, one member each
  | { readonly type: 'method'; readonly write: ResolvedAddress };

interface ResolvedAddress {
  readonly space: Space;                  // 'holdingReg' | 'inputReg' | 'coil' | 'discreteInput'
  readonly addr: number;                  // of this channel
  readonly encoding: Encoding;            // 'bool' for coil and discreteInput
  readonly bitOffset?: number;
  readonly scale: number;                 // 1 when not written
  readonly integer: boolean;              // the schema type is an integer
  readonly blockId?: string;              // absent on an address that is only written
}
```

```ts
interface ChipDefinition {
  readonly id: string; readonly transport: 'onewire';
  readonly vendor: string; readonly device: string; readonly name: string;
  readonly identifies: { readonly familyCode: string };      // upper case, however it is written
  readonly features: readonly ChipFeature[];
}
interface ChipFeature { readonly kind: string; readonly attribute: string; readonly disabled: boolean }   // false when not written
```

Every call returns new, frozen objects. Nothing is cached in the package.

Each `load…` function takes files of its own transport only; for the other one it reports `type` at `transport`. A driver passes `ctx.configDir` (05 §10) as `configDir`.

A built-in driver imports the `load…` function. A driver in a plugin package takes only types from this package (04 §5.1a) and gets `loadDefinition` from the `modbus` namespace of its kit (12 §13):

```ts
// readFile of node:fs/promises
const { plugins, configDir } = ctx;
const loaded = await modbus.loadDefinition('modbus/unipi/xs11', { plugins, configDir, readFile: (path) => readFile(path, 'utf8') });
```

A driver does not call `resolveDefinition` itself: `HwModbusKit.resolveDefinition` (12 §13) finds the `DeviceType`s and calls it.

## 6. Load checks

Every issue of a file is reported at once. `path` points into the file; `code` is `rule`, or `required`, `type` or `unknown-field` for shape (06 §5).

```ts
{ path: ['features', 0, 'value', 'inputReg'], code: 'rule', rule: 'hw.not-writable', message: 'An input register cannot be written' }
```

| `rule` | Rejected | Checked by |
|---|---|---|
| `hw.not-found` | no plugin or file of the id | `loadDefinition` |
| `hw.yaml` | a file that is not YAML | `loadDefinition` |
| `hw.id` | `id` or `transport` that differs from the id asked for | `loadDefinition` |
| `hw.kind` | a kind without a dot; a kind with no type in `types` | both |
| `hw.group` | a group the file does not declare | `loadDefinition` |
| `hw.label` | `labels` of another length than `count`; `label` together with `labels` | `loadDefinition` |
| `hw.block` | an overlap, a count over the limit, an end past address 65535, a repeated id | `loadDefinition` |
| `hw.field` | §4: a missing or unknown key, a name clash, an unknown `variant`, `fixed`, `zero` or `nonZero`, two variants that do not fit `zero` and `nonZero` | `resolveDefinition` |
| `hw.not-writable` | `inputReg` or `discreteInput` on a writable field | `resolveDefinition` |
| `hw.encoding` | §3.5: a type mismatch, `scale` on `bool`; §4: `scale` on the member of `nonZero` | `resolveDefinition` |
| `hw.not-read` | a value with no read address in a block, or split over two blocks | `resolveDefinition` |
| `hw.attribute` | an `attribute` that two features of a chip have | `loadChipDefinition` |

`loadChipDefinition` also checks `hw.not-found`, `hw.yaml`, `hw.id` and the dot of `hw.kind`.

Only a file that does not exist is `hw.not-found`. Any other read error (`EACCES`, …) is not an issue of the file: the `load…` function rejects.

A driver treats any issue as fatal at `configure()` (14 §6, 15 §9, 16 §4).

## 7. Testing

Tier 1 (`basics/03-Testing.md`) only, with `FakePluginRegistry` and a fake `readFile`. Lines and branches are covered 100 %. The addresses are verified on the simulator with `modbus-kit` (12), basics/05 §5.5.

- Lookup: a `custom/` id reads the file and asks no plugin; another id asks the registry and reads under the package root; an id with `..` is rejected.
- Addresses: a table of `addr`, `bitOffset`, strides and `count` against expected per-channel addresses, the 16-bit crossing included.
- `decode` and `encode`: every encoding with its limits, the word order, `scale` with rounding, a value out of range, a register bit that keeps the others.
- Fields: struct, union with shared and overridden members, `@` primitive, `optional()` left out, options filtered by `channels`.
- `fixed` (§4): resolves with only its own members; an unknown variant and a key of another variant are `hw.field`; an address or `options` beside it is `unknown-field`.
- `zero` and `nonZero` (§4): resolve with the one member of each, for every channel; an unknown variant, the same variant twice, a variant with two members, one address for both, a `nonZero` member that is not an integer and a key of a third variant are `hw.field`; `scale` on the `nonZero` member is `hw.encoding`; an address or `options` beside them is `unknown-field`.
- Read and write addresses: the register is read and the coil written when both exist.
- Load checks: one fixture per `rule` of §6, asserting `path`; two faults in one file give two issues.
- The end of a block (§3.2): one whose last address is 65535 loads, one that ends a register or a bit later is `hw.block`.
- A read error other than a missing file rejects.
- Two loads of one file give two equal, frozen objects.
- `loadChipDefinition` (§5): the two files of 16 §4 load, from a plugin and from a `custom/` id; `familyCode: "1d"` gives `1D`; one fixture per rule it checks; a missing `familyCode` is `required`, one that is not two hex digits is `type`; `handshake`, `blocks` and a feature's `count` are `unknown-field`; each function reports a file of the other transport.

## 8. Open

None.
