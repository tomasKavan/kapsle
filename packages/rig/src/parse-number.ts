/** Reads a whole text as one number; `undefined` for anything else, also for an empty text. */
export function parseNumber(text: string): number | undefined {
  const value = text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(value) ? value : undefined;
}
