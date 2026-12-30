/** One device of the candidate list (16 §5.1). */
export interface OnewireCandidate {
  /** 14 upper-case hex digits (16 §5). */
  readonly romId: string;
  readonly familyCode: string;
  /** The last scan saw it; `false` only for an adopted device. */
  readonly present: boolean;
  readonly adopted: boolean;
  /** Absent: no chip definition has this family code. */
  readonly definition?:
    | {
        readonly id: string;
        readonly name: string;
        readonly features: readonly {
          readonly attribute: string;
          readonly kind: string;
          readonly enabled: boolean;
        }[];
      }
    | undefined;
}
