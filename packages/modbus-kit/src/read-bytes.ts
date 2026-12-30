import type { ResolvedBlock } from '@kapsle/hw-definitions';

/** The bytes of a read request and of its normal reply, as RTU frames. */
export function readBytes(type: ResolvedBlock['type'], count: number): number {
  const data = type === 'coil' || type === 'discreteInput' ? Math.ceil(count / 8) : 2 * count;
  // 8 of the request, 5 of the reply around its data.
  return 13 + data;
}
