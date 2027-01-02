import { defineComponent, type DefineSetupFnComponent } from 'vue';

import { notImplemented } from '../not-implemented.js';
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
  defineComponent((props: ItemListProps) => notImplemented('ItemList', props), {
    name: 'ItemList',
    props: { items: { required: true } },
    emits: ['open'],
  });
