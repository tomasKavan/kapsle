/** One option of a union, as written in the file (38 §4). */
export interface ResolvedOption {
  readonly code: number;
  readonly variant: string;
  readonly unit?: string;
  readonly range?: readonly [number, number];
  readonly conversionTime?: string;
}
