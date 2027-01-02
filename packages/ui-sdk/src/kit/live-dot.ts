import { defineComponent, h, resolveComponent, type DefineSetupFnComponent } from 'vue';

import { livenessLook, type Liveness } from './liveness-look.js';
import { useText } from './use-text.js';

/** The props of {@link LiveDot}. */
export interface LiveDotProps {
  readonly state: Liveness;
}

/** A dot next to a value or an item, with its state as text for a screen reader (34-02-02 §9.2). */
export const LiveDot: DefineSetupFnComponent<LiveDotProps> = defineComponent(
  (props: LiveDotProps) => {
    const t = useText();
    return () => {
      const { tone, hollow, text } = livenessLook(props.state);
      const words = t(text);
      return h('span', { class: 'inline-flex shrink-0 items-center', title: words }, [
        h(resolveComponent('UChip'), {
          standalone: true,
          inset: true,
          color: tone,
          ui: { base: hollow ? 'bg-transparent ring-2 ring-inset ring-neutral' : 'ring-0' },
        }),
        h('span', { class: 'sr-only' }, words),
      ]);
    };
  },
  { name: 'LiveDot', props: { state: { required: true } } },
);
