import { defineComponent, type DefineSetupFnComponent } from 'vue';

import { notImplemented } from '../not-implemented.js';
import type { Gate } from './gate-look.js';

/** The props of {@link GatingMarker}. */
export interface GatingMarkerProps {
  readonly gate: Gate;
}

/** Why a control is limited: an icon and its words (34-02-02 §9.2). */
export const GatingMarker: DefineSetupFnComponent<GatingMarkerProps> = defineComponent(
  (props: GatingMarkerProps) => notImplemented('GatingMarker', props),
  { name: 'GatingMarker', props: { gate: { required: true } } },
);
