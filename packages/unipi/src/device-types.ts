import type {
  ChannelType,
  DevicePlugin,
  DeviceType,
  MethodType,
  OptionalEndpointType,
  ReadingType,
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

export const unipiDi: DevicePlugin<UnipiDi['fields']> = () => {
  throw new Error('NotImplemented: unipi.di');
};

export const unipiDo: DevicePlugin<UnipiDo['fields']> = () => {
  throw new Error('NotImplemented: unipi.do');
};

export const unipiRo: DevicePlugin<UnipiSwitch['fields']> = () => {
  throw new Error('NotImplemented: unipi.ro');
};

export const unipiLed: DevicePlugin<UnipiSwitch['fields']> = () => {
  throw new Error('NotImplemented: unipi.led');
};

export const unipiAi: DevicePlugin<UnipiAi['fields']> = () => {
  throw new Error('NotImplemented: unipi.ai');
};

export const unipiAo: DevicePlugin<UnipiAo['fields']> = () => {
  throw new Error('NotImplemented: unipi.ao');
};

export const unipiSectionWatchdog: DevicePlugin<UnipiSectionWatchdog['fields']> = () => {
  throw new Error('NotImplemented: unipi.sectionWatchdog');
};

export const unipiPwmOpt: DevicePlugin<UnipiPwmOpt['fields']> = () => {
  throw new Error('NotImplemented: unipi.pwmOpt');
};

export const unipiInfo: DevicePlugin<UnipiInfo['fields']> = () => {
  throw new Error('NotImplemented: unipi.info');
};

export const unipiStorage: DevicePlugin<UnipiStorage['fields']> = () => {
  throw new Error('NotImplemented: unipi.storage');
};

export const unipiUptime: DevicePlugin<UnipiUptime['fields']> = () => {
  throw new Error('NotImplemented: unipi.uptime');
};

export const unipiLedLevel: DevicePlugin<UnipiLedLevel['fields']> = () => {
  throw new Error('NotImplemented: unipi.ledLevel');
};
