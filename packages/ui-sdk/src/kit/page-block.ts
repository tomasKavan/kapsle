import { h, type FunctionalComponent } from 'vue';

/** The content of one view, in the default slot, with the padding of 34-02-02 §4. */
export const PageBlock: FunctionalComponent = (_props, { slots }) =>
  h('div', { class: 'p-3 md:p-5' }, slots['default']?.());
