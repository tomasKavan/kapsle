import { defineComponent, type DefineSetupFnComponent } from 'vue';

import { notImplemented } from '../not-implemented.js';
import type { ButtonCondition } from './button-state.js';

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
  defineComponent((props: ActionButtonProps) => notImplemented('ActionButton', props), {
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
  });
