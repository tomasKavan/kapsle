/**
 * Counts repeats of each key, for logging with dedup (basics/02 §2.3). Returns the count when it is
 * one to log, a power of two: 1, 2, 4, 8, …
 */
export function createRepeatCounter(): (key: string) => number | undefined {
  const counts = new Map<string, number>();
  return (key) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return Number.isInteger(Math.log2(count)) ? count : undefined;
  };
}
