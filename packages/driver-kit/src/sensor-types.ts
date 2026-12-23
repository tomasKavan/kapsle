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

export const sensorTemp: DevicePlugin<SensorTemp['fields']> = ({
  device,
  channel,
  optional,
  polled,
  Values,
}) =>
  device('sensor.temp', {
    '@': polled({ value: Values.float32({ unit: '°C' }) }, { subscribe: true }),
    valid: optional(polled({ value: Values.bool() }, { subscribe: true })),
    intervalS: optional(channel(Values.uint16({ unit: 's' }))),
  });

function scalar(kind: string): DevicePlugin<SensorScalar['fields']> {
  return ({ device, polled, Values }) =>
    device(kind, { '@': polled({ value: Values.float32() }, { subscribe: true }) });
}

export const sensorHumidity: DevicePlugin<SensorScalar['fields']> = scalar('sensor.humidity');
export const sensorDewPoint: DevicePlugin<SensorScalar['fields']> = scalar('sensor.dewPoint');
export const sensorAbsHumidity: DevicePlugin<SensorScalar['fields']> = scalar('sensor.absHumidity');
export const sensorCo2: DevicePlugin<SensorScalar['fields']> = scalar('sensor.co2');
export const sensorVocIndex: DevicePlugin<SensorScalar['fields']> = scalar('sensor.vocIndex');
export const sensorVocAccuracy: DevicePlugin<SensorScalar['fields']> = scalar('sensor.vocAccuracy');
export const sensorVocCo2Eq: DevicePlugin<SensorScalar['fields']> = scalar('sensor.vocCo2Eq');
export const sensorLux: DevicePlugin<SensorScalar['fields']> = scalar('sensor.lux');
export const sensorPressure: DevicePlugin<SensorScalar['fields']> = scalar('sensor.pressure');
export const sensorVoltage: DevicePlugin<SensorScalar['fields']> = scalar('sensor.voltage');
