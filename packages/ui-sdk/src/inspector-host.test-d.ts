import type * as client from '@kapsle/client';
import type { DriverId, DriverKitIntrospection } from '@kapsle/module-sdk';
import { describe, expectTypeOf, it } from 'vitest';
import type { Ref } from 'vue';

import type * as sdk from './index.js';
import type {
  AppHost,
  DataScope,
  DriverHost,
  ExtensionHost,
  InspectorHost,
  NotificationHandle,
  NotificationSpec,
  PageHost,
} from './index.js';

describe('host context: types', () => {
  it('[34-02-03 §5] `page` is optional: a host in `background` has none', () => {
    expectTypeOf<AppHost['page']>().toEqualTypeOf<PageHost | undefined>();
    expectTypeOf<DriverHost['page']>().toEqualTypeOf<PageHost | undefined>();
    expectTypeOf<Omit<AppHost, 'page'>>().toExtend<AppHost>();
    expectTypeOf<Omit<DriverHost, 'page'>>().toExtend<DriverHost>();
  });

  it('[34-02-03 §5] an ExtensionHost may have no `client`: there is no session yet', () => {
    expectTypeOf<ExtensionHost>().toEqualTypeOf<{
      readonly client?: client.KapsleClient;
      notify: InspectorHost['notify'];
      t: InspectorHost['t'];
      askProof(req: sdk.ProofRequest): Promise<sdk.ProofEntry | null>;
    }>();
  });

  it('[34-02-03 §5] a ProofEntry is what the user entered: a pin, a password, or only the way', () => {
    expectTypeOf<sdk.ProofEntry>().toEqualTypeOf<
      | { readonly kind: 'uv' | 'ack' }
      | { readonly kind: 'pin'; readonly pin: string }
      | { readonly kind: 'password'; readonly password: string }
    >();
  });

  it('[34-02-03 §5] `introspection` of a DriverHost is a Ref of the whole table', () => {
    expectTypeOf<DriverHost['introspection']>().toEqualTypeOf<Ref<DriverKitIntrospection>>();
    expectTypeOf<DriverHost['driverId']>().toEqualTypeOf<DriverId>();
  });

  it('[34-02-03 §5] a notification: `update` takes a part, `mode` too; `result` may be null', () => {
    expectTypeOf<NotificationHandle['update']>()
      .parameter(0)
      .toEqualTypeOf<Partial<NotificationSpec>>();
    expectTypeOf<{ mode: 'flash' }>().toExtend<Parameters<NotificationHandle['update']>[0]>();
    expectTypeOf<NotificationHandle['result']>().toEqualTypeOf<Promise<string | null>>();
  });

  it('[34-02-03 §5] the Drivers app wraps its own host for a driver plugin', () => {
    const wrap = (
      appHost: AppHost,
      id: DriverId,
      introspectionOf: (id: DriverId) => Ref<DriverKitIntrospection>,
      prefixed: (data: InspectorHost['data'], prefix: string) => InspectorHost['data'],
    ): DriverHost => ({
      ...appHost,
      driverId: id,
      introspection: introspectionOf(id),
      notify: (n) => appHost.notify({ ...n, origin: n.origin ?? id, to: `${id}/${n.to ?? ''}` }),
      data: prefixed(appHost.data, `driver.acme.dali-view.${id}.`),
      nav: {
        to: (path) => {
          appHost.nav.to(`${id}/${path}`);
        },
      },
    });

    expectTypeOf(wrap).returns.toEqualTypeOf<DriverHost>();
  });

  it('[34-02-03 §5] a missing key of a DataScope is `undefined`', () => {
    expectTypeOf<DataScope['get']>().returns.resolves.toEqualTypeOf<client.Value | undefined>();
  });

  it('[34-02-03 §5] ProofRequest, Proof and Control are the types of `@kapsle/client`', () => {
    expectTypeOf<sdk.ProofRequest>().toEqualTypeOf<client.ProofNeed>();
    expectTypeOf<sdk.Proof>().toEqualTypeOf<client.WireProof>();
    expectTypeOf<sdk.Control>().toEqualTypeOf<client.Control>();
  });

  it('[34-02-03 §6.5] the re-exported types are those of `@kapsle/client`', () => {
    expectTypeOf<sdk.KapsleClient>().toEqualTypeOf<client.KapsleClient>();
    expectTypeOf<sdk.Value>().toEqualTypeOf<client.Value>();
    expectTypeOf<sdk.ValueSchema>().toEqualTypeOf<client.ValueSchema>();
    expectTypeOf<sdk.LocalizedText>().toEqualTypeOf<client.LocalizedText>();
    expectTypeOf<sdk.Issue>().toEqualTypeOf<client.Issue>();
  });

  it('[34-02-03 §6.5] the browser entry has no ValueType, Codec or Values', () => {
    // @ts-expect-error -- building codecs is Node code
    type NoValueType = sdk.ValueType<string>;
    // @ts-expect-error -- building codecs is Node code
    type NoCodec = sdk.Codec<string>;
    // @ts-expect-error -- building codecs is Node code
    type NoValues = typeof sdk.Values;

    expectTypeOf<[NoValueType, NoCodec, NoValues]>().toBeArray();
  });
});
