import { defineComponent, h, type DefineSetupFnComponent, type SlotsType } from 'vue';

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
> = defineComponent(
  (props: KeyValueProps, { slots }) =>
    () =>
      h(
        'dl',
        { class: 'grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-dense' },
        props.items.flatMap((item) => [
          h('dt', { key: `${item.key} label`, class: 'text-muted' }, item.label),
          h(
            'dd',
            {
              key: item.key,
              class: ['min-w-0 wrap-anywhere', item.mono === true && 'font-mono text-mono'],
            },
            slots[item.key]?.(item) ?? item.value,
          ),
        ]),
      ),
  {
    name: 'KeyValue',
    props: { items: { required: true } },
  },
);
