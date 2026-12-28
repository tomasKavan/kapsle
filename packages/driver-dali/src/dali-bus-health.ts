import { Values, type ValueType } from '@kapsle/module-sdk';

/** The state of one DALI bus (18 §3). */
export interface DaliBusHealth {
  state: 'unknown' | 'probing' | 'online' | 'degraded' | 'offline';
  detail?:
    | 'short-circuit'
    | 'mains-voltage'
    | 'unsuitable-power-supply'
    | 'buffer-full'
    | 'checksum-error'
    | 'invalid-command';
  /** From the injected clock (18 §5). */
  lastGoodAt: Date | null;
}

const STATES = ['unknown', 'probing', 'online', 'degraded', 'offline'] as const;
const DETAILS = [
  'short-circuit',
  'mains-voltage',
  'unsuitable-power-supply',
  'buffer-full',
  'checksum-error',
  'invalid-command',
] as const;

const wireType = Values.struct({
  state: Values.string({ enumValues: [...STATES] }),
  detail: Values.optional(Values.string({ enumValues: [...DETAILS] })),
  /** Absent for `null`. */
  lastGoodAt: Values.optional(Values.timestamp()),
});

/** Wire form of a `DaliBusHealth`. */
export const DaliBusHealthCodec: ValueType<DaliBusHealth> = {
  schema: wireType.schema,
  codec: {
    validate: (wire) => wireType.codec.validate(wire),
    decode: (wire) => {
      const health = wireType.codec.decode(wire);
      const state = STATES.find((known) => known === health.state);
      if (state === undefined) throw new Error(`unknown state ${health.state}`);
      const detail = DETAILS.find((known) => known === health.detail);
      return {
        state,
        ...(detail !== undefined && { detail }),
        lastGoodAt: health.lastGoodAt ?? null,
      };
    },
    encode: ({ state, detail, lastGoodAt }) =>
      wireType.codec.encode({ state, detail, lastGoodAt: lastGoodAt ?? undefined }),
  },
};
