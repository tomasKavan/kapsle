import { ItemList, ListDetail } from '@kapsle/ui-sdk';
import { h, ref } from 'vue';

const ITEMS = [
  { id: 'ext1', title: 'Boiler room' },
  { id: 'dali1', title: 'Hall lights' },
];

export default {
  setup() {
    const open = ref(undefined);
    return () =>
      h(
        ListDetail,
        {
          detail: ITEMS.find(({ id }) => id === open.value)?.title,
          onClose: () => {
            open.value = undefined;
          },
        },
        {
          list: () =>
            h(ItemList, {
              items: ITEMS,
              onOpen: (id) => {
                open.value = id;
              },
            }),
          detail: () => [
            h('p', `Facts of ${open.value}`),
            h('button', { type: 'button' }, 'Identify'),
          ],
        },
      );
  },
};
