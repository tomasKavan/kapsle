import type { DriverId, MessageId } from '@kapsle/module-sdk';

/** Begins the tail a client asks for the progress of its call by: `$getCallProgress.<client id>`. */
export const CALL_PROGRESS = '$getCallProgress.';

/** A `CALL` of one session that has no response yet. */
export interface CallInFlight {
  readonly driver: DriverId;
  /** The internal one; it does not leave the api. */
  readonly id: MessageId;
}

/** The calls in flight of one session, by the client's id (33 §5). */
export type CallsInFlight = Map<string, CallInFlight>;

/** The address a client asks for the progress of its call `clientId` by. */
export const progressAddress = (driver: DriverId, clientId: string): string =>
  `${driver}:${CALL_PROGRESS}${clientId}`;
