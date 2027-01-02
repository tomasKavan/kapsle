import { defineComponent, type DefineSetupFnComponent, type SlotsType } from 'vue';

import { notImplemented } from '../not-implemented.js';

/** One fact of a {@link KeyValue}. */
export interface KeyValueItem {
  /** Unique in the list. It names the slot that replaces `value`. */
  readonly key: string;
  readonly label: string;
  readonly value?: string;
  /** An address or a value is mono, a label is not (34-02-02 §2). */
  readonly mono?: boolean;
}

/** The props of {@link KeyValue}. */
export interface KeyValueProps {
  readonly items: readonly KeyValueItem[];
}

/**
 * The facts of one object, as a `dl` (34-02-02 §9.4).
 *
 * ```vue
 * <KeyValue :items="[{ key: 'type', label: 'Type', value: 'dali' }, { key: 'state', label: 'State' }]">
 *   <template #state><StatusBadge word="running" /></template>
 * </KeyValue>
 * ```
 */
export const KeyValue: DefineSetupFnComponent<
  KeyValueProps,
  [],
  SlotsType<Record<string, KeyValueItem>>
> = defineComponent((props: KeyValueProps) => notImplemented('KeyValue', props), {
  name: 'KeyValue',
  props: { items: { required: true } },
});
