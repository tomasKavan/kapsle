import { defineComponent, type DefineSetupFnComponent } from 'vue';

import { notImplemented } from '../not-implemented.js';
import type { Liveness } from './liveness-look.js';

/** The props of {@link LiveDot}. */
export interface LiveDotProps {
  readonly state: Liveness;
}

/** A dot next to a value or an item, with its state as text for a screen reader (34-02-02 §9.2). */
export const LiveDot: DefineSetupFnComponent<LiveDotProps> = defineComponent(
  (props: LiveDotProps) => notImplemented('LiveDot', props),
  { name: 'LiveDot', props: { state: { required: true } } },
);
