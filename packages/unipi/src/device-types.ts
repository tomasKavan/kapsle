import type {
  ChannelType,
  DevicePlugin,
  DeviceType,
  MethodType,
  OptionalEndpointType,
  ReadingType,
  ValuesApi,
} from '@kapsle/module-sdk';

// The `device` plugins of 12 §11: the manifest names each by its export.

/** A polled `reading` (12 §5). */
export type UnipiReading<F> = ReadingType<F & { polled: { readAt: Date; stale: boolean } }>;

/** A mode of an analog channel with its value in V, mA or Ω (12 §11.1). */
export type AnalogValue<M extends string> = Readonly<{ mode: M; value: number }>;

/** A mode of an analog channel without a value. */
export type AnalogMode<M extends string> = Readonly<{ mode: M }>;

/** The modes of `unipi.ai` that measure a value. */
export type AiMeasuredMode =
  'voltage10' | 'voltage2_5' | 'current20' | 'resistance3w' | 'resistance2w';

/** What `unipi.ai` reads. */
export type AiValue = AnalogMode<'off'> | AnalogValue<AiMeasuredMode>;

/** The modes of `unipi.ao` that drive the output. */
export type AoDrivenMode = 'voltage10' | 'voltage2_5' | 'current20';

/** What `unipi.ao` answers; in `resistance` the value is measured. */
export type AoValue = AnalogValue<AoDrivenMode | 'resistance'>;

/** What `unipi.ao` takes: `resistance` only switches the mode. */
export type AoSetValue = AnalogValue<AoDrivenMode> | AnalogMode<'resistance'>;

/** What `unipi.do` reads and takes. */
export type DoValue =
  Readonly<{ mode: 'bool'; value: boolean }> | Readonly<{ mode: 'pwm'; value: number }>;

/** `unipi.di`: a digital input, its debounce time and its direct switch. */
export type UnipiDi = DeviceType<{
  readonly '@': UnipiReading<{ value: boolean; counter: number }>;
  readonly debounce: ChannelType<number>;
  readonly directSwitch: OptionalEndpointType<
    ChannelType<Readonly<{ enable: boolean; polarity: boolean; toggle: boolean }>>
  >;
}>;

/** `unipi.do`: a digital output, on/off or PWM duty. */
export type UnipiDo = DeviceType<{ readonly '@': ChannelType<DoValue> }>;

/** `unipi.ro` and `unipi.led`: one on/off output. */
export type UnipiSwitch = DeviceType<{ readonly '@': ChannelType<boolean> }>;

/** `unipi.ai`: an analog input and the mode it measures in. */
export type UnipiAi = DeviceType<{
  readonly '@': UnipiReading<{ value: AiValue }>;
  readonly inputMode: ChannelType<AnalogMode<'off' | AiMeasuredMode>>;
}>;

/** `unipi.ao`: an analog output. */
export type UnipiAo = DeviceType<{ readonly '@': ChannelType<AoValue, AoSetValue> }>;

/** `unipi.sectionWatchdog`: the watchdog of one section. */
export type UnipiSectionWatchdog = DeviceType<{
  readonly enabled: ChannelType<boolean>;
  readonly rebootDetected: UnipiReading<{ value: boolean }>;
  readonly timeoutMs: ChannelType<number>;
  readonly saveConfig: MethodType<void>;
  readonly reset: MethodType<void>;
}>;

/** `unipi.pwmOpt`: the PWM settings shared by the `unipi.do` of a section. */
export type UnipiPwmOpt = DeviceType<{
  readonly prescaler: ChannelType<number>;
  readonly cycle: ChannelType<number>;
}>;

/** `unipi.info`: the identification of a board. */
export type UnipiInfo = DeviceType<{
  readonly firmwareVersion: UnipiReading<{ value: number }>;
  readonly firmwareId: UnipiReading<{ value: number }>;
  readonly hardwareId: UnipiReading<{ value: number }>;
  readonly serial: UnipiReading<{ value: number }>;
  readonly vref: UnipiReading<{ value: number }>;
}>;

/** `unipi.storage`: the wear of a controller's storage. */
export type UnipiStorage = DeviceType<{
  readonly eraseCyclesPct: UnipiReading<{ value: number }>;
  readonly goodBlocksPct: UnipiReading<{ value: number }>;
  readonly powerCycles: OptionalEndpointType<UnipiReading<{ value: number }>>;
  readonly vendor1: OptionalEndpointType<UnipiReading<{ value: number }>>;
  readonly vendor2: OptionalEndpointType<UnipiReading<{ value: number }>>;
  readonly vendor3: OptionalEndpointType<UnipiReading<{ value: number }>>;
}>;

/** `unipi.uptime`: the uptime of a sensor (12 §11.3). */
export type UnipiUptime = DeviceType<{ readonly '@': UnipiReading<{ value: number }> }>;

/** `unipi.ledLevel`: the level of a status LED, 1–100 %. */
export type UnipiLedLevel = DeviceType<{ readonly '@': ChannelType<number> }>;

export const unipiDi: DevicePlugin<UnipiDi['fields']> = ({
  device,
  channel,
  optional,
  polled,
  Values,
}) =>
  device('unipi.di', {
    '@': polled({ value: Values.bool(), counter: Values.uint32() }, { subscribe: true }),
    debounce: channel(Values.uint16({ unit: 'ms' })),
    directSwitch: optional(
      channel(
        Values.struct({ enable: Values.bool(), polarity: Values.bool(), toggle: Values.bool() }),
      ),
    ),
  });

export const unipiDo: DevicePlugin<UnipiDo['fields']> = ({ device, channel, Values }) =>
  device('unipi.do', {
    '@': channel(
      Values.union('mode', {
        bool: Values.struct({ value: Values.bool() }),
        pwm: Values.struct({ value: Values.uint16() }),
      }),
      { subscribe: true },
    ),
  });

function onOff(kind: string): DevicePlugin<UnipiSwitch['fields']> {
  return ({ device, channel, Values }) =>
    device(kind, { '@': channel(Values.bool(), { subscribe: true }) });
}

export const unipiRo: DevicePlugin<UnipiSwitch['fields']> = onOff('unipi.ro');
export const unipiLed: DevicePlugin<UnipiSwitch['fields']> = onOff('unipi.led');

/** The modes that `unipi.ai` and `unipi.ao` share, with their units and limits (12 §11.1). */
function drivenModes(Values: ValuesApi) {
  return {
    voltage10: Values.struct({ value: Values.float32({ unit: 'V', min: 0, max: 10 }) }),
    voltage2_5: Values.struct({ value: Values.float32({ unit: 'V', min: 0, max: 2.5 }) }),
    current20: Values.struct({ value: Values.float32({ unit: 'mA', min: 0, max: 20 }) }),
  };
}

function ohms(Values: ValuesApi, max: number) {
  return Values.struct({ value: Values.float32({ unit: 'Ω', min: 0, max }) });
}

export const unipiAi: DevicePlugin<UnipiAi['fields']> = ({ device, channel, polled, Values }) => {
  const none = Values.struct({});
  return device('unipi.ai', {
    '@': polled(
      {
        value: Values.union('mode', {
          off: none,
          ...drivenModes(Values),
          resistance3w: ohms(Values, 2_000),
          resistance2w: ohms(Values, 100_000),
        }),
      },
      { subscribe: true },
    ),
    inputMode: channel(
      Values.union('mode', {
        off: none,
        voltage10: none,
        voltage2_5: none,
        current20: none,
        resistance3w: none,
        resistance2w: none,
      }),
    ),
  });
};

export const unipiAo: DevicePlugin<UnipiAo['fields']> = ({ device, channel, Values }) => {
  const driven = drivenModes(Values);
  return device('unipi.ao', {
    '@': channel(Values.union('mode', { ...driven, resistance: ohms(Values, 2_000) }), {
      subscribe: true,
      set: Values.union('mode', { ...driven, resistance: Values.struct({}) }),
    }),
  });
};

export const unipiSectionWatchdog: DevicePlugin<UnipiSectionWatchdog['fields']> = ({
  device,
  channel,
  method,
  polled,
  Values,
}) =>
  device('unipi.sectionWatchdog', {
    enabled: channel(Values.bool()),
    rebootDetected: polled({ value: Values.bool() }, { subscribe: true }),
    timeoutMs: channel(Values.uint16()),
    saveConfig: method('mutates', Values.void),
    reset: method('mutates', Values.void),
  });

export const unipiPwmOpt: DevicePlugin<UnipiPwmOpt['fields']> = ({ device, channel, Values }) =>
  device('unipi.pwmOpt', {
    prescaler: channel(Values.uint16()),
    cycle: channel(Values.uint16()),
  });

export const unipiInfo: DevicePlugin<UnipiInfo['fields']> = ({ device, polled, Values }) => {
  const uint16 = polled({ value: Values.uint16() });
  return device('unipi.info', {
    firmwareVersion: uint16,
    firmwareId: uint16,
    hardwareId: uint16,
    serial: polled({ value: Values.uint32() }),
    vref: uint16,
  });
};

export const unipiStorage: DevicePlugin<UnipiStorage['fields']> = ({
  device,
  optional,
  polled,
  Values,
}) => {
  const uint16 = polled({ value: Values.uint16() });
  return device('unipi.storage', {
    eraseCyclesPct: uint16,
    goodBlocksPct: uint16,
    powerCycles: optional(uint16),
    vendor1: optional(uint16),
    vendor2: optional(uint16),
    vendor3: optional(uint16),
  });
};

export const unipiUptime: DevicePlugin<UnipiUptime['fields']> = ({ device, polled, Values }) =>
  device('unipi.uptime', { '@': polled({ value: Values.float32() }, { subscribe: true }) });

export const unipiLedLevel: DevicePlugin<UnipiLedLevel['fields']> = ({ device, channel, Values }) =>
  device('unipi.ledLevel', { '@': channel(Values.uint16({ unit: '%', min: 1, max: 100 })) });
