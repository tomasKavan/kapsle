import type { PrimitiveSchema, Value } from '@kapsle/client';
import type { DriverId } from '@kapsle/module-sdk';
import { defineComponent, type DefineSetupFnComponent } from 'vue';

import type { DisabledReason } from '../kit/button-state.js';
import { notImplemented } from '../not-implemented.js';
import type { FormLimits } from './check-draft.js';

/** The props of {@link ValueControl}. */
export interface ValueControlProps {
  /** A single value. For a struct, a union, an array or a record use `SchemaForm`. */
  readonly schema: PrimitiveSchema;
  /** The current value; `undefined` when it is not known. Shown until the caller gives another. */
  readonly value: Value | undefined;
  readonly limits: FormLimits;
  /** The name of the input. */
  readonly label: string;
  /** Only a screen reader gets the label: the row around the control shows it. */
  readonly labelHidden?: boolean | undefined;
  /** The driver that lists the choices of a `ref` (09 §3.13). */
  readonly driverId?: DriverId | undefined;
  /** Present: the control is disabled. */
  readonly disabled?: DisabledReason | undefined;
  /** The last change waits for its answer (34 §3). */
  readonly pending?: boolean | undefined;
}

/**
 * The control of one value that acts at once, without a form (34-02-02 §9.3): a switch for a bool, a
 * select for a closed set. What is typed is sent with Enter or the Set button, never on leaving the
 * field (34 §6). It emits `change` with a value that has no issue.
 *
 * ```vue
 * <ValueControl :schema="schema" :value="lang" limits="binding" label="Language" @change="save" />
 * ```
 */
export const ValueControl: DefineSetupFnComponent<
  ValueControlProps,
  { change: (value: Value) => void }
> = defineComponent((props: ValueControlProps) => notImplemented('ValueControl', props), {
  name: 'ValueControl',
  // no type for `value`: Vue would turn '' and a missing value into a boolean
  props: {
    schema: { required: true },
    value: {},
    limits: { required: true },
    label: { required: true },
    labelHidden: { type: Boolean },
    driverId: {},
    disabled: {},
    pending: { type: Boolean },
  },
  emits: ['change'],
});
