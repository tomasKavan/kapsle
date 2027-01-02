import { defineComponent, h, resolveComponent, useId, type DefineSetupFnComponent } from 'vue';

import { buttonState, type ButtonCondition } from './button-state.js';
import { GatingMarker } from './gating-marker.js';

/** The props of {@link ActionButton}. */
export interface ActionButtonProps extends ButtonCondition {
  /** Left out: `solid`, the one action that moves forward. `danger` destroys or stops. */
  readonly look?: 'solid' | 'outline' | 'ghost' | 'danger' | undefined;
  /** 32, 28 and 24 high. Left out: `md`. */
  readonly size?: 'md' | 'sm' | 'xs' | undefined;
  /** A name from the icon set of the host. */
  readonly icon?: string | undefined;
  /** Shows only the icon; the label is then its name and its tooltip (34-02-02 §5). */
  readonly iconOnly?: boolean | undefined;
}

const LOOKS = {
  solid: { color: 'primary', variant: 'solid' },
  outline: { color: 'neutral', variant: 'outline' },
  ghost: { color: 'neutral', variant: 'ghost' },
  danger: { color: 'error', variant: 'solid' },
} as const;

/**
 * A button that says why it is disabled, and what it does while it waits (34-02-02 §9.1). In both
 * states it emits no `click`.
 *
 * ```vue
 * <ActionButton label="Apply" :busy="applying ? 'Applying…' : undefined" @click="apply" />
 * <ActionButton label="Set…" :disabled="{ kind: 'privilege', privilege: 'manage' }" />
 * ```
 */
export const ActionButton: DefineSetupFnComponent<ActionButtonProps, { click: () => void }> =
  defineComponent(
    (props: ActionButtonProps, { emit }) => {
      const reasonId = useId();
      return () => {
        const state = buttonState(props);
        const reason = state.kind === 'disabled' ? state.reason : undefined;
        const words = reason?.kind === 'text' ? reason.text : undefined;
        const tooltip = [props.iconOnly === true ? state.label : undefined, words]
          .filter((text) => text !== undefined)
          .join(' · ');

        const button = h(resolveComponent('UButton'), {
          ...LOOKS[props.look ?? 'solid'],
          size: props.size ?? 'md',
          ...(props.iconOnly === true
            ? { 'aria-label': state.label, square: true }
            : { label: state.label }),
          ...(state.kind === 'busy'
            ? { icon: 'lucide:loader-circle', ui: { leadingIcon: 'animate-spin' } }
            : { icon: props.icon }),
          // not `disabled`: such a button takes no focus, so a keyboard would not reach the reason
          'aria-disabled': state.kind === 'enabled' ? undefined : 'true',
          'aria-busy': state.kind === 'busy' ? 'true' : undefined,
          'aria-describedby': reason === undefined ? undefined : reasonId,
          onClick: () => {
            if (state.kind === 'enabled') emit('click');
          },
        });
        return h('span', { class: 'inline-flex items-center gap-2 align-middle' }, [
          h(resolveComponent('UTooltip'), { text: tooltip }, { default: () => button }),
          reason === undefined
            ? undefined
            : reason.kind === 'text'
              ? h('span', { id: reasonId, class: 'sr-only' }, reason.text)
              : h(GatingMarker, { id: reasonId, gate: reason }),
        ]);
      };
    },
    {
      name: 'ActionButton',
      props: {
        label: { required: true },
        disabled: {},
        busy: {},
        look: {},
        size: {},
        icon: {},
        iconOnly: { type: Boolean },
      },
      emits: ['click'],
    },
  );
