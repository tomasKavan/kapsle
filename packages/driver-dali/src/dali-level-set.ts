import { Values, type ValueType } from '@kapsle/module-sdk';

/** What a `SET` of a level takes (18 §9.1). */
export interface DaliLevelSet {
  /** 0 is off, never a low level (18 §9.2). */
  readonly intensity: number;
  /** A fixed 200 ms fade, or off at once; the gear's `fadeTime` is not changed (18 §9.2). */
  readonly instant: boolean;
}

/** Wire form of a `DaliLevelSet`; an absent `instant` is `false`. */
export const DaliLevelSetCodec: ValueType<DaliLevelSet> = Values.struct({
  intensity: Values.uint8({ min: 0, max: 254 }),
  instant: Values.bool({ default: false }),
});
