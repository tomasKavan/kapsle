import { defineComponent, h, resolveComponent, type DefineSetupFnComponent } from 'vue';

import { LiveDot } from './live-dot.js';
import type { Liveness } from './liveness-look.js';

/** One row of an {@link ItemList}. */
export interface ListItem {
  /** Unique in the list. */
  readonly id: string;
  readonly title: string;
  /** The line below the title. */
  readonly meta?: string;
  /** Left out: no dot. */
  readonly state?: Liveness;
}

/** The props of {@link ItemList}. */
export interface ItemListProps {
  readonly items: readonly ListItem[];
}

/** Items to open: a dot, a title, a line of meta, a chevron (34-02-02 §9.4). */
export const ItemList: DefineSetupFnComponent<ItemListProps, { open: (id: string) => void }> =
  defineComponent(
    (props: ItemListProps, { emit }) =>
      () =>
        h(
          'ul',
          { role: 'list', class: 'divide-y divide-default' },
          props.items.map(({ id, title, meta, state }) =>
            h('li', { key: id }, [
              h(
                'button',
                {
                  type: 'button',
                  class:
                    'flex w-full cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-start hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary',
                  onClick: () => {
                    emit('open', id);
                  },
                },
                [
                  state === undefined ? undefined : h(LiveDot, { state }),
                  h('span', { class: 'grid min-w-0 flex-1' }, [
                    h('span', { class: 'truncate font-medium' }, title),
                    meta === undefined
                      ? undefined
                      : h('span', { class: 'truncate text-xs text-muted' }, meta),
                  ]),
                  h(resolveComponent('UIcon'), {
                    name: 'chevron-right',
                    class: 'size-4 shrink-0 text-dimmed',
                  }),
                ],
              ),
            ]),
          ),
        ),
    {
      name: 'ItemList',
      props: { items: { required: true } },
      emits: ['open'],
    },
  );
