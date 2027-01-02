import type { Issue, Value, ValueSchema } from '@kapsle/client';
import type { DriverId } from '@kapsle/module-sdk';
import {
  computed,
  defineComponent,
  h,
  shallowRef,
  useId,
  watch,
  type DefineSetupFnComponent,
  type SlotsType,
  type VNode,
} from 'vue';

import { isEqualValue } from '../is-equal-value.js';
import { ActionButton } from '../kit/action-button.js';
import { buttonState, type DisabledReason } from '../kit/button-state.js';
import { useIsLive } from '../kit/use-is-live.js';
import { useText } from '../kit/use-text.js';
import type { FormLimits } from './check-draft.js';
import { drawField, drawMembers, type FieldsContext } from './draw-fields.js';
import { formControl } from './form-control.js';
import { answerForm, editForm, startForm, submitForm, type FormState } from './form-state.js';
import { issueText } from './issue-text.js';
import { useRefSource } from './use-ref-source.js';
import { useStable } from './use-stable.js';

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
> = defineComponent(
  (props: SchemaFormProps, { slots, emit }) => {
    const text = useText();
    const isLive = useIsLive();
    const id = useId();
    const refs = useRefSource(() => props.driverId);
    const schema = useStable(() => props.schema);
    const value = useStable(() => props.value);
    const issues = useStable(() => props.issues);
    const control = computed(() => formControl(schema.value));
    const spec = computed(() => ({ schema: schema.value, limits: props.limits }));

    const start = (): FormState =>
      answerForm(spec.value, startForm(spec.value, value.value), issues.value ?? []);
    const state = shallowRef(start());
    watch([schema, value], () => {
      state.value = start();
    });
    // the end of `busy` is an answer too: the server may refuse the next value for the same reason
    watch([issues, () => props.busy] as const, ([now, busy], [before, wasBusy]) => {
      const isAnswered = wasBusy !== undefined && busy === undefined;
      if (now !== before || isAnswered)
        state.value = answerForm(spec.value, state.value, now ?? []);
    });

    const submit = (): void => {
      const button = buttonState({
        label: props.submitLabel,
        disabled: props.disabled,
        busy: props.busy,
      });
      if (button.kind !== 'enabled' || !isLive.value) return;
      const submitted = submitForm(spec.value, state.value);
      state.value = submitted.state;
      if (submitted.value !== undefined) emit('submit', submitted.value);
    };

    const errorAt: FieldsContext['errorAt'] = (at, onKey = false) => {
      const { ownIssues, serverIssues } = state.value;
      const messages = [...ownIssues, ...serverIssues]
        .filter((placed) => placed.onKey === onKey && isEqualValue(placed.at, at))
        .map((placed) => issueText(placed, text));
      return messages.length === 0 ? undefined : [...new Set(messages)].join(' · ');
    };

    /** A struct or a union fills the form; any other value is its one field. */
    const drawContent = (form: FieldsContext): readonly (VNode | undefined)[] => {
      const place = { schema: schema.value, draft: state.value.draft, at: [] };
      const { kind } = control.value;
      if (kind === 'struct' || kind === 'union' || kind === 'none') {
        const error = errorAt([]);
        return [
          ...drawMembers(form, { ...place, control: control.value }),
          error === undefined
            ? undefined
            : h('p', { key: 'form error', role: 'alert', class: 'text-xs text-error' }, error),
        ];
      }
      const named = schema.value.type === 'void' ? undefined : schema.value;
      const field = {
        name: '',
        label: named?.label ?? { en: 'Value' },
        hint: named?.hint,
        optional: false,
        control: control.value,
      };
      return [drawField(form, { ...place, field })];
    };

    return () =>
      h(
        'form',
        {
          novalidate: true,
          onSubmit: (event: Event) => {
            event.preventDefault();
            submit();
          },
        },
        // a form in a modal is outside the fieldset of the frame (34 §3)
        h('fieldset', { class: 'grid min-w-0 gap-4', disabled: !isLive.value }, [
          ...drawContent({
            id,
            refs: refs.value,
            text,
            errorAt,
            edit: (at, edit) => {
              state.value = editForm(spec.value, state.value, at, edit);
            },
          }),
          h('div', { key: 'actions', class: 'flex flex-wrap items-center justify-end gap-2' }, [
            // with it the browser submits on Enter; `ActionButton` is no submit button
            h('button', { type: 'submit', hidden: true }),
            slots.actions?.(),
            h(ActionButton, {
              label: props.submitLabel,
              disabled: props.disabled,
              busy: props.busy,
              onClick: submit,
            }),
          ]),
        ]),
      );
  },
  {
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
  },
);
