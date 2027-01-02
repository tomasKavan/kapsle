import { defineComponent, type DefineSetupFnComponent } from 'vue';

import { notImplemented } from '../not-implemented.js';

/** The props of {@link StatusBadge}. */
export interface StatusBadgeProps {
  /** A `StatusWord`, or the plugin's own words: those are `neutral`. */
  readonly word: string;
}

/** A status word in its tone (34-02-02 §8). */
export const StatusBadge: DefineSetupFnComponent<StatusBadgeProps> = defineComponent(
  (props: StatusBadgeProps) => notImplemented('StatusBadge', props),
  { name: 'StatusBadge', props: { word: { type: String, required: true } } },
);
