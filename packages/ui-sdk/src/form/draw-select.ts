import type { Value } from '@kapsle/client';
import { h, resolveComponent, type VNode } from 'vue';

import type { useText } from '../kit/use-text.js';
import type { RefOption } from './ref-options.js';

/** What a select shows and does. */
export interface SelectSpec {
  readonly options: readonly RefOption[];
  readonly value: Value | undefined;
  readonly search: boolean;
  /** The name of the input when no label on the page gives it. */
  readonly name: string | undefined;
  readonly disabled: boolean;
  readonly loading: boolean;
  readonly text: ReturnType<typeof useText>;
  readonly onPick: (value: Value) => void;
}

/** A select of a closed set or of a ref; with a search when there are many options. */
export function drawSelect(spec: SelectSpec): VNode {
  const { options, text } = spec;
  // By index: the select of Nuxt UI takes no '' as a value, and 7 and '7' are two options.
  const items = options.map(({ label, path, isMissing }, i) => ({
    value: String(i),
    label: isMissing ? `${text(label)} (${text({ en: 'not in the list' })})` : text(label),
    description: path,
  }));
  const picked = options.findIndex(({ value }) => value === spec.value);

  return h(resolveComponent(spec.search ? 'USelectMenu' : 'USelect'), {
    class: 'w-full',
    items,
    valueKey: 'value',
    ...(spec.search ? { filterFields: ['label', 'description'] } : {}),
    modelValue: picked === -1 ? undefined : String(picked),
    'aria-label': spec.name,
    disabled: spec.disabled,
    loading: spec.loading,
    'onUpdate:modelValue': (index: unknown) => {
      const option = options[Number(index)];
      if (option !== undefined) spec.onPick(option.value);
    },
  });
}
