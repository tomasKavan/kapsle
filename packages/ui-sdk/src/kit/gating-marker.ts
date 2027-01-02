import { defineComponent, h, resolveComponent, type DefineSetupFnComponent } from 'vue';

import { gateLook, type Gate } from './gate-look.js';
import { useText } from './use-text.js';

/** The props of {@link GatingMarker}. */
export interface GatingMarkerProps {
  readonly gate: Gate;
}

/** Why a control is limited: an icon and its words (34-02-02 §9.2). */
export const GatingMarker: DefineSetupFnComponent<GatingMarkerProps> = defineComponent(
  (props: GatingMarkerProps) => {
    const t = useText();
    return () => {
      const { icon, text } = gateLook(props.gate);
      return h(
        'span',
        {
          class: 'inline-flex items-center gap-1 align-middle text-xs whitespace-nowrap text-muted',
        },
        [h(resolveComponent('UIcon'), { name: icon, class: 'size-3.5 shrink-0' }), t(text)],
      );
    };
  },
  { name: 'GatingMarker', props: { gate: { required: true } } },
);
