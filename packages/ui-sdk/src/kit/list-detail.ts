import { defineComponent, h, type DefineSetupFnComponent, type SlotsType, type VNode } from 'vue';

import { SlideoverStack } from './slideover-stack.js';

/** The props of {@link ListDetail}. */
export interface ListDetailProps {
  /** The title of the open detail. Left out: only the list is shown. */
  readonly detail?: string | undefined;
}

/**
 * A list and the detail of one item (34-02-01 §6): a slideover beside the list; on a phone a full
 * page with a back arrow. For a detail that opens a second level use `SlideoverStack`.
 *
 * ```vue
 * <ListDetail :detail="device?.name" @close="nav.to('')">
 *   <template #list><ItemList :items="items" @open="nav.to" /></template>
 *   <template #detail>…</template>
 * </ListDetail>
 * ```
 */
export const ListDetail: DefineSetupFnComponent<
  ListDetailProps,
  { close: () => void },
  SlotsType<{ list?: () => VNode[]; detail?: () => VNode[] }>
> = defineComponent(
  (props: ListDetailProps, { slots, emit }) =>
    () =>
      h('div', [
        slots['list']?.(),
        h(
          SlideoverStack,
          {
            panels: props.detail === undefined ? [] : [{ id: 'detail', title: props.detail }],
            // its only level: each change closes it
            'onUpdate:panels': () => {
              emit('close');
            },
          },
          { detail: () => slots['detail']?.() ?? [] },
        ),
      ]),
  {
    name: 'ListDetail',
    props: { detail: {} },
    emits: ['close'],
  },
);
