import { defineComponent, h, type DefineSetupFnComponent, type SlotsType, type VNode } from 'vue';

import { panelButtons } from './panel-buttons.js';

/** The props of {@link ListDetail}. */
export interface ListDetailProps {
  /** The title of the open detail. Left out: only the list is shown. */
  readonly detail?: string | undefined;
}

/**
 * A list and the detail of one item (34-02-01 §6): beside the list, which stays in use; on a phone
 * a full page with a back arrow.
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
    () => {
      const isOpen = props.detail !== undefined;
      const close = (): void => {
        emit('close');
      };
      return h('div', { class: 'flex items-start' }, [
        h('div', { class: ['min-w-0 flex-1', isOpen && 'max-md:hidden'] }, slots['list']?.()),
        isOpen
          ? h(
              'section',
              {
                'aria-label': props.detail,
                class: 'min-w-0 flex-1 border-default md:self-stretch md:border-s',
              },
              [
                h('div', { class: 'flex min-h-13 items-center gap-2 px-4' }, [
                  h(
                    'h2',
                    { class: 'min-w-0 flex-1 truncate text-base font-semibold' },
                    props.detail,
                  ),
                  ...panelButtons({ back: 'phone', onBack: close, onClose: close }),
                ]),
                h('div', { class: 'p-4' }, slots['detail']?.()),
              ],
            )
          : undefined,
      ]);
    },
  {
    name: 'ListDetail',
    props: { detail: {} },
    emits: ['close'],
  },
);
