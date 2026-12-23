import type {
  ChannelType,
  DevicePlugin,
  DeviceType,
  OptionalEndpointType,
  ReadingType,
} from '@kapsle/module-sdk';

// The `device` plugins of 09 §3.14: the manifest names each by its export.

/** A polled `reading` of one `value` (09 §3.14). */
export type SensorReading<T> = ReadingType<
  { value: T } & { polled: { readAt: Date; stale: boolean } }
>;

/** `sensor.temp`: the temperature in °C, its validity and the reading interval. */
export type SensorTemp = DeviceType<{
  readonly '@': SensorReading<number>;
  readonly valid: OptionalEndpointType<SensorReading<boolean>>;
  readonly intervalS: OptionalEndpointType<ChannelType<number>>;
}>;

/** Every other `sensor.*` kind: one number. */
export type SensorScalar = DeviceType<{ readonly '@': SensorReading<number> }>;

function notImplemented(): never {
  throw new Error('NotImplemented');
}

export const sensorTemp: DevicePlugin<SensorTemp['fields']> = notImplemented;
export const sensorHumidity: DevicePlugin<SensorScalar['fields']> = notImplemented;
export const sensorDewPoint: DevicePlugin<SensorScalar['fields']> = notImplemented;
export const sensorAbsHumidity: DevicePlugin<SensorScalar['fields']> = notImplemented;
export const sensorCo2: DevicePlugin<SensorScalar['fields']> = notImplemented;
export const sensorVocIndex: DevicePlugin<SensorScalar['fields']> = notImplemented;
export const sensorVocAccuracy: DevicePlugin<SensorScalar['fields']> = notImplemented;
export const sensorVocCo2Eq: DevicePlugin<SensorScalar['fields']> = notImplemented;
export const sensorLux: DevicePlugin<SensorScalar['fields']> = notImplemented;
export const sensorPressure: DevicePlugin<SensorScalar['fields']> = notImplemented;
export const sensorVoltage: DevicePlugin<SensorScalar['fields']> = notImplemented;
