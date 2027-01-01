import { describe, expectTypeOf, it } from 'vitest';

import type {
  AppHost,
  AppRoute,
  Control,
  DriverHost,
  ExtensionHost,
  InspectorAppModule,
  InspectorConfigModule,
  InspectorDriverModule,
  InspectorExtensionModule,
  Proof,
  ProofRequest,
  SettingItem,
  Value,
  VueComponent,
} from './index.js';

interface SolarConfig {
  readonly inverter: string;
  readonly peakKw: number;
}

const view = (): Promise<VueComponent> => Promise.resolve({});

describe('browser modules: types', () => {
  it('[34-02-03 §4] an app module has lazy routes; `background` may return a cleanup', () => {
    const routes = [
      { path: '', component: view },
      { path: 'history', component: view },
    ];
    const plain = { routes } satisfies InspectorAppModule;
    const silent = { routes, background: () => undefined } satisfies InspectorAppModule;
    const cleaned = {
      routes,
      background: (host) => host.client.subscribe('inv1:alarm', () => undefined),
    } satisfies InspectorAppModule;

    expectTypeOf(plain).toExtend<InspectorAppModule>();
    expectTypeOf(silent).toExtend<InspectorAppModule>();
    expectTypeOf(cleaned.background).returns.toEqualTypeOf<() => void>();
    expectTypeOf<{ background: () => void }>().not.toExtend<InspectorAppModule>();
  });

  it('[34-02-03 §5] `satisfies InspectorAppModule<C>` gives `host.instance.config` as C', () => {
    const module = {
      routes: [],
      background(host) {
        expectTypeOf(host).toEqualTypeOf<AppHost<SolarConfig>>();
        expectTypeOf(host.instance.config).toEqualTypeOf<SolarConfig>();
      },
    } satisfies InspectorAppModule<SolarConfig>;

    expectTypeOf(module).toExtend<InspectorAppModule<SolarConfig>>();
    expectTypeOf<AppHost['instance']['config']>().toBeUnknown();
  });

  it("[34-02-03 §4] the `background` of a driver module gets the driver's host", () => {
    const module = {
      routes: [{ path: '', component: view }],
      background(host) {
        expectTypeOf(host).toEqualTypeOf<DriverHost>();
        return () => undefined;
      },
    } satisfies InspectorDriverModule;

    expectTypeOf(module).toExtend<InspectorDriverModule>();
    expectTypeOf<{ background: () => void }>().not.toExtend<InspectorDriverModule>();
  });

  it('[34-02-03 §4] a config module is one lazy component', () => {
    expectTypeOf<InspectorConfigModule>().toEqualTypeOf<{
      readonly component: () => Promise<VueComponent>;
    }>();
  });

  it('[34-02-03 §4] every member of an extension module is optional', () => {
    const empty = {} satisfies InspectorExtensionModule;

    expectTypeOf(empty).toExtend<InspectorExtensionModule>();
  });

  it('[34-02-03 §4] the hooks of an extension module', () => {
    type Hooks = Required<InspectorExtensionModule>;

    expectTypeOf<Hooks['hello']>().toEqualTypeOf<(out: Record<string, Value>) => void>();
    expectTypeOf<Hooks['onControl']>().toEqualTypeOf<(msg: Control, host: ExtensionHost) => void>();
    expectTypeOf<Hooks['onClose']>().toEqualTypeOf<(code: number, host: ExtensionHost) => void>();
    expectTypeOf<Hooks['proof']>().toEqualTypeOf<
      (req: ProofRequest, host: ExtensionHost) => Promise<Proof>
    >();
  });

  it('[34-02-03 §5] the auth extension makes its Proof from the answer of `askProof`', () => {
    const sign = (req: ProofRequest): Proof => ({ nonce: req.nonce, kind: 'uv' });
    const module = {
      async proof(req, host) {
        const entry = await host.askProof(req);
        if (entry === null) throw new Error('cancelled');
        return entry.kind === 'uv' ? sign(req) : { nonce: req.nonce, ...entry };
      },
    } satisfies InspectorExtensionModule;

    expectTypeOf(module).toExtend<InspectorExtensionModule>();
  });

  it('[34-02-03 §4] the slots: a lazy `user` component and the `settings` items', () => {
    type Slots = Required<NonNullable<InspectorExtensionModule['slots']>>;
    const language: SettingItem = {
      key: 'lang',
      label: { en: 'Language' },
      type: { type: 'primitive', format: 'string' },
      default: 'en',
      apply(value, host) {
        expectTypeOf(value).toEqualTypeOf<Value>();
        expectTypeOf(host).toEqualTypeOf<ExtensionHost>();
      },
    };
    const module = { slots: { settings: [language] } } satisfies InspectorExtensionModule;

    expectTypeOf(module).toExtend<InspectorExtensionModule>();
    expectTypeOf<Slots['user']>().toEqualTypeOf<() => Promise<VueComponent>>();
    expectTypeOf<Slots['settings']>().toEqualTypeOf<readonly SettingItem[]>();
  });

  it('[34-02-03 §5] an AppRoute is lazy, nests, and has no other field of the router', () => {
    expectTypeOf<keyof AppRoute>().toEqualTypeOf<'path' | 'name' | 'component' | 'children'>();
    expectTypeOf<AppRoute['component']>().toEqualTypeOf<() => Promise<VueComponent>>();
    expectTypeOf<AppRoute['children']>().toEqualTypeOf<readonly AppRoute[] | undefined>();

    // @ts-expect-error -- a plugin has no navigation guard
    const guarded: AppRoute = { path: '', component: view, beforeEnter: () => true };
    expectTypeOf(guarded).toEqualTypeOf<AppRoute>();
  });
});
