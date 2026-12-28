import { RejectedPayload, SourceTimeout, SourceUnreachable } from '@kapsle/driver-kit';
import {
  encode,
  type ResolvedAddress,
  type ResolvedNode,
  type ResolvedValueNode,
} from '@kapsle/hw-definitions';
import type { CallOutcome, Deadline, Value, ValueSchema } from '@kapsle/module-sdk';

import type { ModbusExceptionKind } from '../modbus-exception-kind.js';
import type { ModbusTransport } from '../modbus-transport.js';
import type { ScanCache } from './scan-cache.js';
import { derivedValue, schemaOf, variantNodes } from './schema-of.js';
import type { WireBindCtx } from './wire-bind-ctx.js';
import { writeFailure } from './write-failure.js';

/** The most registers one write takes (11 §4). */
const MAX_REGISTERS = 123;

interface Leaf {
  readonly node: ResolvedValueNode;
  readonly address: ResolvedAddress;
  readonly value: number | boolean;
}

interface Registers {
  readonly address: number;
  readonly words: readonly number[];
}

type Send = () => Promise<CallOutcome<unknown, ModbusExceptionKind>>;

interface Leaves {
  /** The old ways of derived modes, switched off before the values. */
  readonly offs: Leaf[];
  readonly values: Leaf[];
  /** Mode tags: written after the values. */
  readonly tags: Leaf[];
  /** The values whose register goes through 0: 0 before the tags, the value after them. */
  readonly shared: Set<Leaf>;
}

type Union = Extract<ResolvedNode, { type: 'union' }>;

/** What the unit holds before the `SET`. */
interface Before {
  /** The value that names a mode; `undefined` when the mode is not known. */
  modeOf(source: ResolvedValueNode): number | boolean | undefined;
  readonly cache: ScanCache;
}

type Derived = Extract<ResolvedNode, { type: 'derived' }>;

/**
 * Writes one `SET` (12 §7). `value` is the wire value, after the field's codec.
 * Every write ends by `deadline`. The cache is patched only when every write succeeded.
 * A register that the old mode may drive the output with is set to 0 before the mode changes.
 * A derived mode switches the old way off before it sets the new one.
 * `inDoubt` names the blocks whose mode cannot be trusted, although the cache has it.
 *
 * @throws RejectedPayload before anything is sent, or when the unit refuses the first write
 * @throws SourceUnreachable when the first write was not sent
 * @throws SourceTimeout when the `SET` may have been applied, or a part of it was
 */
export async function writeValue(
  schema: ValueSchema,
  node: ResolvedNode,
  value: Value,
  ctx: WireBindCtx,
  deadline: Deadline,
  inDoubt: (blockId: string) => boolean,
): Promise<void> {
  const leaves: Leaves = { offs: [], values: [], tags: [], shared: new Set() };
  collect(schema, node, value, leaves, {
    modeOf: ({ read }) =>
      read.blockId !== undefined && inDoubt(read.blockId) ? undefined : ctx.cache.get(read),
    cache: ctx.cache,
  });
  const phases = [
    leaves.offs,
    leaves.values.map((leaf) => (leaves.shared.has(leaf) ? zeroed(leaf) : leaf)),
    leaves.tags,
    leaves.values.filter((leaf) => leaves.shared.has(leaf)),
  ];
  // Planned apart, so that a mode never shares a request with a value.
  const sends = phases.flatMap((phase) => plan(phase, ctx, deadline));
  for (const [index, send] of sends.entries()) {
    const outcome = await send();
    if (!outcome.ok) throw failure(outcome, index > 0);
  }
  for (const leaf of phases.flat()) {
    ctx.cache.patch(leaf.node.read, leaf.value);
  }
}

function collect(
  schema: ValueSchema,
  node: ResolvedNode,
  value: Value,
  into: Leaves,
  before: Before,
): void {
  switch (node.type) {
    case 'value':
      addLeaf(node, value, into.values);
      return;
    case 'struct':
      collectMembers(schemaOf(schema, 'struct').fields, node.members, mapping(value), into, before);
      return;
    case 'union': {
      const { tag, variants } = schemaOf(schema, 'union');
      const members = mapping(value);
      const name = members[tag];
      const option = node.options.find((o) => o.variant === name);
      if (option === undefined) {
        throw new RejectedPayload(`this channel has no option ${JSON.stringify(name)}`);
      }
      const { fields } = schemaOf(variants[option.variant], 'struct');
      const from = into.values.length;
      collectMembers(fields, variantNodes(node, option.variant), members, into, before);
      throughZero(node, option.variant, before.modeOf(node.tag), into, from);
      addLeaf(node.tag, option.code, into.tags);
      return;
    }
    case 'fixed': {
      const { tag, variants } = schemaOf(schema, 'union');
      const members = mapping(value);
      requireVariant(members[tag], [node.variant]);
      const { fields } = schemaOf(variants[node.variant], 'struct');
      collectMembers(fields, node.members, members, into, before);
      return;
    }
    case 'derived': {
      const { tag, variants } = schemaOf(schema, 'union');
      const members = mapping(value);
      const variant = requireVariant(members[tag], [node.zero, node.nonZero]);
      const { fields } = schemaOf(variants[variant], 'struct');
      collectMembers(fields, variantNodes(node, variant), members, into, before);
      switchOff(node, variant, into, before);
      return;
    }
    case 'method':
      throw new Error('a method has no value');
  }
}

function collectMembers(
  fields: Readonly<Record<string, ValueSchema>>,
  nodes: Readonly<Record<string, ResolvedNode>>,
  values: Readonly<Record<string, Value>>,
  into: Leaves,
  before: Before,
): void {
  for (const [name, field] of Object.entries(fields)) {
    const node = nodes[name];
    const value = values[name];
    if (node !== undefined && value !== undefined) collect(field, node, value, into, before);
  }
}

/** `name`, when it is one of the variants this node has. */
function requireVariant(name: Value | undefined, variants: readonly string[]): string {
  const variant = variants.find((each) => each === name);
  if (variant === undefined) {
    throw new RejectedPayload(`this channel has no option ${JSON.stringify(name)}`);
  }
  return variant;
}

/**
 * Switches off the other way of a derived mode, unless the mode is known to be `variant` already,
 * with the other register off.
 */
function switchOff(node: Derived, variant: string, into: Leaves, before: Before): void {
  const other = derivedValue(node, variant === node.zero ? node.nonZero : node.zero);
  const number = before.modeOf(derivedValue(node, node.nonZero));
  const current = number === undefined ? undefined : number === 0 ? node.zero : node.nonZero;
  // Another master can leave both on: then the number alone does not tell what drives the output.
  const held = before.cache.get(other.read);
  if (current === variant && (held === false || held === 0)) return;
  addLeaf(other, other.write?.encoding === 'bool' ? false : 0, into.offs);
}

/**
 * Marks each value of `variant`, from `into.values[from]` on, whose register the old mode uses.
 * With the old mode not known, any other option counts.
 */
function throughZero(
  node: Union,
  variant: string,
  code: number | boolean | undefined,
  into: Leaves,
  from: number,
): void {
  const old = node.options.find((o) => o.code === code);
  const others = (old === undefined ? node.options : [old]).filter((o) => o.variant !== variant);
  const used = others.flatMap((o) =>
    Object.values(variantNodes(node, o.variant)).flatMap(writesOf),
  );
  for (const leaf of into.values.slice(from)) {
    if (used.some((address) => overlap(address, leaf.address))) into.shared.add(leaf);
  }
}

function zeroed(leaf: Leaf): Leaf {
  return { ...leaf, value: typeof leaf.value === 'boolean' ? false : 0 };
}

/** The addresses the values of `node` are written to, mode tags aside. */
function writesOf(node: ResolvedNode): readonly ResolvedAddress[] {
  switch (node.type) {
    case 'value':
      return node.write === undefined ? [] : [node.write];
    case 'struct':
      return Object.values(node.members).flatMap(writesOf);
    case 'union':
      return Object.values(node.variants).flatMap((members) =>
        Object.values(members).flatMap(writesOf),
      );
    case 'fixed':
      return Object.values(node.members).flatMap(writesOf);
    case 'derived':
      return Object.values(node.variants).flatMap((members) =>
        Object.values(members).flatMap(writesOf),
      );
    case 'method':
      return [];
  }
}

function overlap(a: ResolvedAddress, b: ResolvedAddress): boolean {
  if (a.space !== b.space) return false;
  if (a.addr >= b.addr + size(b) || b.addr >= a.addr + size(a)) return false;
  return a.bitOffset === undefined || b.bitOffset === undefined || a.bitOffset === b.bitOffset;
}

/** How many coils or registers `address` takes. */
function size(address: ResolvedAddress): number {
  if (address.space === 'coil' || address.bitOffset !== undefined) return 1;
  const words = encode(address, 0);
  return words.ok ? words.value.length : 1;
}

function addLeaf(node: ResolvedValueNode, value: Value, into: Leaf[]): void {
  if (node.write === undefined) return;
  if (typeof value !== 'number' && typeof value !== 'boolean') {
    throw new RejectedPayload(`a register takes a number or a bool, not ${typeof value}`);
  }
  into.push({ node, address: node.write, value });
}

function isMapping(value: Value): value is Readonly<Record<string, Value>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mapping(value: Value): Readonly<Record<string, Value>> {
  if (!isMapping(value)) throw new RejectedPayload('expected an object');
  return value;
}

/** The requests for `leaves`. Encodes all of them, so that a bad value sends nothing. */
function plan(
  leaves: readonly Leaf[],
  { tx, unitId }: WireBindCtx,
  deadline: Deadline,
): readonly Send[] {
  const to = { unitId, deadline };
  const singles: Send[] = [];
  const registers: Registers[] = [];
  for (const { address, value } of leaves) {
    const { space, addr, bitOffset } = address;
    if (space === 'coil') {
      if (typeof value !== 'boolean') throw new RejectedPayload('a coil takes a bool');
      singles.push(() => tx.writeSingleCoil({ ...to, address: addr, value }));
    } else if (bitOffset !== undefined) {
      if (typeof value !== 'boolean') throw new RejectedPayload('a bit takes a bool');
      const mask = 1 << bitOffset;
      singles.push(() =>
        tx.updateRegister({ ...to, address: addr, mask, value: value ? mask : 0 }),
      );
    } else {
      const words = encode(address, value);
      if (!words.ok)
        throw new RejectedPayload(`cannot encode: ${words.issues.map((i) => i.code).join(', ')}`);
      registers.push({ address: addr, words: words.value });
    }
  }
  return [...singles, ...batch(registers).map((run) => writeRegisters(tx, to, run))];
}

/** Joins neighbours into one request, never splitting the words of one value. */
function batch(registers: readonly Registers[]): readonly Registers[] {
  const runs: Registers[] = [];
  for (const next of [...registers].sort((a, b) => a.address - b.address)) {
    const last = runs.at(-1);
    if (
      last !== undefined &&
      last.address + last.words.length === next.address &&
      last.words.length + next.words.length <= MAX_REGISTERS
    ) {
      runs[runs.length - 1] = { address: last.address, words: [...last.words, ...next.words] };
    } else {
      runs.push(next);
    }
  }
  return runs;
}

function writeRegisters(
  tx: ModbusTransport,
  to: { readonly unitId: number; readonly deadline: Deadline },
  { address, words }: Registers,
): Send {
  const [first, ...rest] = words;
  return first !== undefined && rest.length === 0
    ? () => tx.writeSingleRegister({ ...to, address, value: first })
    : () => tx.writeMultipleRegisters({ ...to, address, values: [...words] });
}

/** The first row of the table of 12 §7 that fits. */
function failure(
  outcome: Extract<CallOutcome<unknown, ModbusExceptionKind>, { ok: false }>,
  partly: boolean,
): Error {
  const { kind, detail } = writeFailure(outcome);
  if (partly || kind === 'timeout') return new SourceTimeout(detail);
  if (kind === 'unreachable') return new SourceUnreachable(detail);
  return new RejectedPayload(detail);
}
