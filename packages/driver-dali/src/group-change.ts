import type { DaliAddress, DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';

/** One ADD TO GROUP (`member`) or REMOVE FROM GROUP. */
export interface GroupChange {
  readonly group: number;
  readonly member: boolean;
}

/** Group numbers in their one form: ascending, each once. */
export function groupSet(groups: Iterable<number>): readonly number[] {
  return [...new Set(groups)].sort((a, b) => a - b);
}

/** What turns the groups `from` into `to` (18 §9.1). */
export function groupChanges(
  from: readonly number[],
  to: readonly number[],
): readonly GroupChange[] {
  return [
    ...from.filter((group) => !to.includes(group)).map((group) => ({ group, member: false })),
    ...groupSet(to)
      .filter((group) => !from.includes(group))
      .map((group) => ({ group, member: true })),
  ];
}

/** `groups` after `changes`. */
export function withChanges(
  groups: readonly number[],
  changes: readonly GroupChange[],
): readonly number[] {
  const next = new Set(groups);
  for (const { group, member } of changes) {
    if (member) next.add(group);
    else next.delete(group);
  }
  return groupSet(next);
}

export function groupFrame(t: DaliAddress, { group, member }: GroupChange): DaliFrame {
  return member ? DaliFrames.addToGroup(t, group) : DaliFrames.removeFromGroup(t, group);
}
