import type { Issue, UnionSchema, Value, ValueSchema } from '@kapsle/module-sdk';

import { derivedTagSchema } from './address-schema.js';
import type { ChannelContext } from './channel-context.js';
import { resolveWritten } from './parse-written.js';
import { formatOf, isBoolOrNumber, isInteger, resolvePrimitive } from './resolve-value.js';
import type { ResolvedAddress } from './resolved-address.js';
import type { ResolvedNode, ResolvedValueNode } from './resolved-node.js';
import { ruleIssue } from './rule-issue.js';
import { checkOtherVariants, variantMembers, variantWritten, type Mapping } from './union-keys.js';

/** The one member of a variant that `zero` or `nonZero` names. */
interface Member {
  readonly variant: string;
  readonly name: string;
  readonly schema: ValueSchema;
}

function onlyMember(
  context: ChannelContext,
  union: UnionSchema,
  variant: string,
  path: Issue['path'],
): Member | undefined {
  const members = variantMembers(union, variant);
  if (members === undefined) {
    context.issues.push(ruleIssue(path, 'hw.field', `No variant "${variant}"`));
    return undefined;
  }
  const [first, second] = Object.entries(members);
  if (first === undefined || second !== undefined || !isBoolOrNumber(formatOf(first[1]))) {
    const message = `"${variant}" does not have exactly one member, a bool or a number`;
    context.issues.push(ruleIssue(path, 'hw.field', message));
    return undefined;
  }
  return { variant, name: first[0], schema: first[1] };
}

function hasScale(written: Value | undefined): boolean {
  return typeof written === 'object' && written !== null && Object.hasOwn(written, 'scale');
}

function sameAddress(a: ResolvedAddress, b: ResolvedAddress): boolean {
  return a.space === b.space && a.addr === b.addr && a.bitOffset === b.bitOffset;
}

/** Whether an address one value is read from or written to is one of the other's. */
function shareAddress(a: ResolvedValueNode, b: ResolvedValueNode): boolean {
  const others = [b.read, b.write ?? b.read];
  return [a.read, a.write ?? a.read].some((own) => others.some((each) => sameAddress(own, each)));
}

/** The node of a union whose tag follows a value (38 §4). */
export function resolveDerived(
  context: ChannelContext,
  union: UnionSchema,
  mapping: Mapping,
  path: Issue['path'],
  writable: boolean,
): ResolvedNode | undefined {
  const tagPath = [...path, union.tag];
  return resolveWritten(context, derivedTagSchema, mapping[union.tag], tagPath, (tag) => {
    const { zero, nonZero } = tag;
    if (zero === nonZero) {
      context.issues.push(ruleIssue(path, 'hw.field', '`zero` and `nonZero` name one variant'));
      return undefined;
    }
    const off = onlyMember(context, union, zero, [...tagPath, 'zero']);
    const on = onlyMember(context, union, nonZero, [...tagPath, 'nonZero']);
    if (off === undefined || on === undefined) return undefined;
    checkOtherVariants(context, union, mapping, [zero, nonZero, off.name, on.name], path);

    const resolveMember = ({ variant, name, schema }: Member) => {
      const [written, at] = variantWritten(context, [name], mapping, path, variant)(name);
      return { node: resolvePrimitive(context, schema, written, at, writable), written, at };
    };
    const low = resolveMember(off);
    const high = resolveMember(on);
    // The value that decides: 0 has to be 0 in the register too.
    if (!isInteger(formatOf(on.schema))) {
      const message = 'The member of `nonZero` is not an integer';
      context.issues.push(ruleIssue(high.at, 'hw.field', message));
    } else if (hasScale(high.written)) {
      const message = 'The member of `nonZero` has no scale';
      context.issues.push(ruleIssue(high.at, 'hw.encoding', message));
    }
    if (low.node === undefined || high.node === undefined) return undefined;
    if (shareAddress(low.node, high.node)) {
      context.issues.push(ruleIssue(path, 'hw.field', 'Both variants use one address'));
    }
    return {
      type: 'derived',
      zero,
      nonZero,
      variants: { [zero]: { [off.name]: low.node }, [nonZero]: { [on.name]: high.node } },
    };
  });
}
