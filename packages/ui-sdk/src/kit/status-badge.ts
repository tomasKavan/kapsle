import { defineComponent, h, resolveComponent, type DefineSetupFnComponent } from 'vue';

import { statusTone } from './status-tone.js';

/** The props of {@link StatusBadge}. */
export interface StatusBadgeProps {
  /** A `StatusWord`, or the plugin's own words: those are `neutral`. */
  readonly word: string;
}

/** A status word in its tone (34-02-02 §8). */
export const StatusBadge: DefineSetupFnComponent<StatusBadgeProps> = defineComponent(
  (props: StatusBadgeProps) => () =>
    h(resolveComponent('UBadge'), {
      color: statusTone(props.word),
      variant: 'soft',
      label: props.word,
    }),
  { name: 'StatusBadge', props: { word: { type: String, required: true } } },
);
