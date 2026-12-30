import type { Value } from '@kapsle/module-sdk';
import { describe, expectTypeOf, it } from 'vitest';

import type { RawFeature } from './index.js';

describe('RawFeature: types', () => {
  it('[38 §3.3] `kind` and `count` are required, `group`, `label` and `labels` are not', () => {
    expectTypeOf<RawFeature['kind']>().toEqualTypeOf<string>();
    expectTypeOf<RawFeature['count']>().toEqualTypeOf<number>();
    expectTypeOf<Required<Pick<RawFeature, 'group' | 'label' | 'labels'>>>().toEqualTypeOf<{
      readonly group: string;
      readonly label: string;
      readonly labels: readonly string[];
    }>();

    expectTypeOf<{ kind: 'unipi.di'; count: 4 }>().toExtend<RawFeature>();
    expectTypeOf<{ kind: 'unipi.di' }>().not.toExtend<RawFeature>();
    expectTypeOf<{ count: 4 }>().not.toExtend<RawFeature>();
    expectTypeOf<{ kind: 'unipi.di'; count: '4' }>().not.toExtend<RawFeature>();
    expectTypeOf<{ kind: 'unipi.di'; count: 4; group: 1 }>().not.toExtend<RawFeature>();
    expectTypeOf<{ kind: 'unipi.di'; count: 4; label: 1 }>().not.toExtend<RawFeature>();
    expectTypeOf<{ kind: 'unipi.di'; count: 4; labels: 'DI' }>().not.toExtend<RawFeature>();
  });

  it('[38 §3.3] every other key is a value', () => {
    expectTypeOf<RawFeature[string]>().toEqualTypeOf<Value>();

    const feature: RawFeature = {
      kind: 'unipi.di',
      count: 4,
      group: 'di',
      labels: ['DI1.1', 'DI1.2', 'DI1.3', 'DI1.4'],
      value: { discreteInput: { addr: 0 } },
      debounce: { holdingReg: { addr: 1010, encoding: 'uint16' } },
    };
    expectTypeOf(feature).toExtend<RawFeature>();
    expectTypeOf<{ kind: 'unipi.di'; count: 4; value: () => void }>().not.toExtend<RawFeature>();
  });

  it('[38 §3.3] every field and every other key is `readonly`', () => {
    const write = (feature: RawFeature): void => {
      // @ts-expect-error -- read-only
      feature.kind = 'unipi.do';
      // @ts-expect-error -- read-only
      feature.count = 1;
      // @ts-expect-error -- read-only
      feature.group = 'do';
      // @ts-expect-error -- read-only
      feature.label = 'DO';
      // @ts-expect-error -- read-only
      feature.labels = ['DO'];
      // @ts-expect-error -- read-only
      feature['value'] = 1;
    };
    expectTypeOf(write).returns.toBeVoid();
  });
});
