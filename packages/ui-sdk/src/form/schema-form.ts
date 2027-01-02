import type { Issue, Value, ValueSchema } from '@kapsle/client';
import type { DriverId } from '@kapsle/module-sdk';
import { defineComponent, type DefineSetupFnComponent, type SlotsType, type VNode } from 'vue';

import type { DisabledReason } from '../kit/button-state.js';
import { notImplemented } from '../not-implemented.js';
import type { FormLimits } from './check-draft.js';

/** The props of {@link SchemaForm}. */
export interface SchemaFormProps {
  readonly schema: ValueSchema;
  /** What the form starts with. Another value starts it again; an equal one does not. */
  readonly value?: Value | undefined;
  readonly limits: FormLimits;
  /** The issues the server answered with, their paths inside `schema`. */
  readonly issues?: readonly Issue[] | undefined;
  /** The driver that lists the choices of a `ref` (09 §3.13). */
  readonly driverId?: DriverId | undefined;
  /** The label of the button that submits: "Call". */
  readonly submitLabel: string;
  /** Present: the form cannot be submitted. */
  readonly disabled?: DisabledReason | undefined;
  /** Present: the value was sent. Shown instead of `submitLabel`: "Calling…". */
  readonly busy?: string | undefined;
}

/**
 * A form drawn from a schema (06 §4), with the button that submits it. It checks each edit, shows
 * its errors after the first try to submit, and emits `submit` with a value that has none. Nothing
 * else sends: not a change, not leaving a field (34 §6).
 *
 * The slot `actions` holds more buttons beside it, such as Cancel. `isLongForm` says whether the
 * form fits a modal.
 *
 * ```vue
 * <SchemaForm :schema="args" limits="advisory" :driver-id="host.driverId"
 *   submit-label="Call" :busy="calling ? 'Calling…' : undefined" @submit="call" />
 * ```
 */
export const SchemaForm: DefineSetupFnComponent<
  SchemaFormProps,
  { submit: (value: Value) => void },
  SlotsType<{ actions?: () => VNode[] }>
> = defineComponent((props: SchemaFormProps) => notImplemented('SchemaForm', props), {
  name: 'SchemaForm',
  // no type for `value`: Vue would turn '' and a missing value into a boolean
  props: {
    schema: { required: true },
    value: {},
    limits: { required: true },
    issues: {},
    driverId: {},
    submitLabel: { required: true },
    disabled: {},
    busy: {},
  },
  emits: ['submit'],
});
