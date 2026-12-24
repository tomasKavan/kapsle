import type { EndpointType, OptionalEndpointType } from '@kapsle/module-sdk';

/** The fields of any `DeviceType`, whatever their values and refusals. */
export type DeviceFields = Record<
  string,
  EndpointType<unknown, unknown, string> | OptionalEndpointType
>;
