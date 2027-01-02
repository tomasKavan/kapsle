import { defineComponent, type DefineSetupFnComponent, type SlotsType } from 'vue';

import { notImplemented } from '../not-implemented.js';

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
  SlotsType<{ list: undefined; detail: undefined }>
> = defineComponent((props: ListDetailProps) => notImplemented('ListDetail', props), {
  name: 'ListDetail',
  props: { detail: {} },
  emits: ['close'],
});
