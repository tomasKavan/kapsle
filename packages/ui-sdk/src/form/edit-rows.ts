import type { DraftRow } from './draft.js';

/** The rows without the one at `row`. */
export function removeRow<T extends DraftRow>(rows: readonly T[], row: number): readonly T[] {
  rowAt(rows, row);
  return rows.toSpliced(row, 1);
}

/** The rows with the one at `row` moved to `to`. */
export function moveRow<T extends DraftRow>(
  rows: readonly T[],
  row: number,
  to: number,
): readonly T[] {
  const moved = rowAt(rows, row);
  rowAt(rows, to);
  return rows.toSpliced(row, 1).toSpliced(to, 0, moved);
}

/** The rows with the one at `row` changed. */
export function changeRow<T extends DraftRow>(
  rows: readonly T[],
  row: number,
  change: (now: T) => T,
): readonly T[] {
  return rows.with(row, change(rowAt(rows, row)));
}

/** An id that no row has. */
export function nextRowId(rows: readonly DraftRow[]): number {
  return rows.reduce((highest, { id }) => Math.max(highest, id), -1) + 1;
}

function rowAt<T>(rows: readonly T[], index: number): T {
  const row = rows[index];
  if (row === undefined) throw new Error(`no row ${String(index)}`);
  return row;
}
