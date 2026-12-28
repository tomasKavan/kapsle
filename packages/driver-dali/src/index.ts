/** This package's own npm name. */
export const packageName: string = '@kapsle/driver-dali';

export {
  DaliBusTransactionCodec,
  DaliFrameCodec,
  type DaliAddress,
  type DaliAnswer,
  type DaliBusTransaction,
  type DaliFrame,
} from './frame-model.js';
export { DaliFrames } from './frames.js';
export {
  DaliStatusBitsCodec,
  queryActualLevel,
  queryGroups0to7,
  queryGroups8to15,
  queryStatus,
  type DaliQuery,
  type DaliStatusBits,
} from './queries.js';
