import type { FirstAddress } from './first-address.js';
import type { ResolvedOption } from './resolved-option.js';

/** The addresses of a value as written, by space (38 §3.4). */
export interface WrittenAddresses {
  readonly holdingReg?: Omit<FirstAddress, 'space'>;
  readonly inputReg?: Omit<FirstAddress, 'space'>;
  readonly coil?: Pick<FirstAddress, 'addr' | 'stride'>;
  readonly discreteInput?: Pick<FirstAddress, 'addr' | 'stride'>;
}

/** A value as written (38 §3.5). */
export interface WrittenValue extends WrittenAddresses {
  readonly scale?: number;
}

/** The tag of a union as written (38 §4). */
export interface WrittenTag extends WrittenAddresses {
  readonly options: readonly (ResolvedOption & { readonly channels?: readonly number[] })[];
}

/** The tag of a union without a tag register (38 §4). */
export interface WrittenFixedTag {
  readonly fixed: string;
}

/** The tag of a union that follows a value (38 §4). */
export interface WrittenDerivedTag {
  readonly zero: string;
  readonly nonZero: string;
}
