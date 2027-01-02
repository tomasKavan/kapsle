/** The limits of a number input. */
export interface NumberSteps {
  readonly min: number | undefined;
  readonly max: number | undefined;
  /** Left out: 1. */
  readonly step: number | undefined;
}

/**
 * The text of a number input after an arrow key. Integers keep every digit, also past 2^53.
 *
 * @returns `undefined` when the text is no number
 */
export function stepNumber(
  text: string,
  steps: NumberSteps,
  direction: 1 | -1,
): string | undefined {
  const { min = -Infinity, max = Infinity, step = 1 } = steps;
  const from = text.trim() === '' ? '0' : text.trim();
  if (/^-?\d+$/.test(from) && Number.isInteger(step)) {
    const next = BigInt(from) + BigInt(step) * BigInt(direction);
    return String(next < min ? min : next > max ? max : next);
  }
  const number = Number(from);
  if (!Number.isFinite(number)) return undefined;
  // 15 digits: what a float64 holds for sure, so 0.1 + 0.2 is 0.3
  const next = Number((number + step * direction).toPrecision(15));
  return String(Math.min(Math.max(next, min), max));
}
