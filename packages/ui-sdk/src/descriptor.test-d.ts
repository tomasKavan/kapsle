import type { Plugin, PluginMeta, ValueType } from '@kapsle/module-sdk';
import { describe, expectTypeOf, it } from 'vitest';

import type {
  InspectorAppDescriptor,
  InspectorAppPlugin,
  InspectorConfigDescriptor,
  InspectorConfigPlugin,
  InspectorDriverPlugin,
  InspectorExtensionPlugin,
  InspectorPluginDescriptor,
} from './descriptor.js';

const META = { label: { en: 'Solar board', cs: 'Solární panel' } };
const MODULE = './dist/inspector/entry.js';

describe('descriptor: types', () => {
  it('[34-02-03 §3] the "Solar board" factory is an InspectorAppPlugin', () => {
    const solarBoard: InspectorAppPlugin = ({ Values }) => ({
      meta: { ...META, description: { en: 'Inverter output and alarms' } },
      module: MODULE,
      styles: ['./dist/inspector/entry.css'],
      app: {
        instances: 'multi',
        config: Values.struct({
          inverter: Values.string({ label: 'Inverter driver', hint: 'inv1' }),
          peakKw: Values.float32({ label: 'Peak power', unit: 'kW', default: 10 }),
        }),
        menu: { label: { en: 'Solar' }, icon: 'sun' },
      },
    });

    expectTypeOf(solarBoard).toExtend<Plugin<InspectorAppDescriptor>>();
  });

  it('[34-02-03 §3] each alias is the Plugin of its descriptor', () => {
    expectTypeOf<InspectorDriverPlugin>().toEqualTypeOf<Plugin<InspectorPluginDescriptor>>();
    expectTypeOf<InspectorAppPlugin>().toEqualTypeOf<Plugin<InspectorAppDescriptor>>();
    expectTypeOf<InspectorExtensionPlugin>().toEqualTypeOf<Plugin<InspectorPluginDescriptor>>();
  });

  it('[34-02-03 §3] InspectorConfigPlugin is the Plugin of InspectorConfigDescriptor', () => {
    expectTypeOf<InspectorConfigDescriptor>().toExtend<InspectorPluginDescriptor>();
    expectTypeOf<InspectorConfigPlugin>().toEqualTypeOf<Plugin<InspectorConfigDescriptor>>();
  });

  it('[34-02-03 §3] `forKind` is required on an inspector-config: one of four plugin kinds', () => {
    const base = { meta: META, for: 'auth', module: MODULE };

    expectTypeOf<InspectorConfigDescriptor['forKind']>().toEqualTypeOf<
      'driver' | 'api' | 'inspector-app' | 'ws-extension'
    >();

    const good: InspectorConfigPlugin = () => ({ ...base, forKind: 'ws-extension' });
    // @ts-expect-error -- `forKind` is missing
    const missing: InspectorConfigPlugin = () => base;
    // @ts-expect-error -- `device` is not one of the four
    const unknown: InspectorConfigPlugin = () => ({ ...base, forKind: 'device' });
    expectTypeOf([good, missing, unknown]).toExtend<InspectorConfigPlugin[]>();
  });

  it('[34-02-03 §3] the base has `meta`, `module`, and optional `for` and `styles`, no more', () => {
    expectTypeOf<InspectorPluginDescriptor>().toEqualTypeOf<{
      readonly meta: PluginMeta;
      readonly for?: string;
      readonly module: string;
      readonly styles?: readonly string[];
    }>();
  });

  it('[34-02-03 §3] `app` needs `instances` and `menu.icon`', () => {
    type App = InspectorAppDescriptor['app'];

    expectTypeOf<App['instances']>().toEqualTypeOf<'fixed' | 'single' | 'multi'>();
    expectTypeOf<App['config']>().toEqualTypeOf<ValueType<unknown> | undefined>();
    expectTypeOf<{ instances: 'fixed'; menu: { icon: string } }>().toExtend<App>();
    expectTypeOf<{ instances: 'many'; menu: { icon: string } }>().not.toExtend<App>();
    expectTypeOf<{ menu: { icon: string } }>().not.toExtend<App>();
    expectTypeOf<{ instances: 'fixed' }>().not.toExtend<App>();
    expectTypeOf<{ instances: 'fixed'; menu: { label: string } }>().not.toExtend<App>();
  });
});
