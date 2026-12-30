import type { Issue } from '@kapsle/module-sdk';
import { z } from 'zod';

import { ruleIssue } from './rule-issue.js';
import type { Space } from './space.js';

// The most one Modbus read returns (Modbus Application Protocol §6.1–§6.4), in registers or bits.
const LIMITS: Readonly<Record<Space, number>> = {
  holdingReg: 125,
  inputReg: 125,
  coil: 2000,
  discreteInput: 2000,
};

// Addresses are 0–65535 in each space (38 §3.2, 11 §4).
const ADDRESS_SPACE = 65_536;

// Each key on its own: a fault in one leaves the checks of the others. `NaN` compares false.
const lenientBlock = z
  .object({
    id: z.string().optional().catch(undefined),
    type: z.enum(['holdingReg', 'inputReg', 'coil', 'discreteInput']).optional().catch(undefined),
    start: z.int().nonnegative().catch(Number.NaN),
    count: z.int().positive().catch(Number.NaN),
  })
  .catch({ start: Number.NaN, count: Number.NaN });

type LenientBlock = z.infer<typeof lenientBlock>;

/** `hw.block` (38 §3.2): a repeated id, a count over the limit, an end past the space, an overlap. */
export function checkBlocks(blocks: readonly unknown[]): readonly Issue[] {
  const parsed = blocks.map((block) => lenientBlock.parse(block));
  return parsed.flatMap((block, index) => {
    const earlier = parsed.slice(0, index);
    const issues: Issue[] = [];
    const report = (message: string, ...key: string[]): void => {
      issues.push(ruleIssue(['blocks', index, ...key], 'hw.block', message));
    };
    const { id, type, count } = block;
    if (id !== undefined && earlier.some((other) => other.id === id)) {
      report(`Block id "${id}" is used twice`, 'id');
    }
    if (type !== undefined && count > LIMITS[type]) {
      report(`A ${type} block holds at most ${String(LIMITS[type])}`, 'count');
    }
    if (block.start + count > ADDRESS_SPACE) {
      report(`A block ends at address ${String(ADDRESS_SPACE - 1)} at the latest`);
    }
    if (earlier.some((other) => overlap(block, other))) {
      report('Overlaps an earlier block of the same type');
    }
    return issues;
  });
}

function overlap(a: LenientBlock, b: LenientBlock): boolean {
  return (
    a.type !== undefined &&
    a.type === b.type &&
    a.start < b.start + b.count &&
    b.start < a.start + a.count
  );
}
