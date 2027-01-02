import type { PrimitiveSchema, Value } from '@kapsle/client';
import type { DriverId } from '@kapsle/module-sdk';
import {
  computed,
  defineComponent,
  h,
  resolveComponent,
  shallowRef,
  watch,
  type DefineSetupFnComponent,
  type VNode,
} from 'vue';

import { ActionButton } from '../kit/action-button.js';
import type { DisabledReason } from '../kit/button-state.js';
import { GatingMarker } from '../kit/gating-marker.js';
import { useIsLive } from '../kit/use-is-live.js';
import { useText } from '../kit/use-text.js';
import type { FormLimits } from './check-draft.js';
import { drawInput, isInputControl, type InputControl } from './draw-input.js';
import type { DraftEdit } from './edit-draft.js';
import { formControl } from './form-control.js';
import { editForm, startForm, submitForm, type FormState } from './form-state.js';
import { issueText } from './issue-text.js';
import { useRefSource } from './use-ref-source.js';
import { useStable } from './use-stable.js';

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

/** Whether a change of the control is the whole act; else the user types, then sends. */
const isPicker = ({ kind }: InputControl): boolean =>
  kind === 'switch' || kind === 'checkbox' || kind === 'select' || kind === 'ref';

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
> = defineComponent(
  (props: ValueControlProps, { emit }) => {
    const text = useText();
    const isLive = useIsLive();
    const refs = useRefSource(() => props.driverId);
    const schema = useStable(() => props.schema);
    const value = useStable(() => props.value);
    const control = computed(() => formControl(schema.value, 'at-once'));
    const spec = computed(() => ({ schema: schema.value, limits: props.limits }));
    /** `null` is "no value yet", but for a `json`, where it is a value. */
    const isKnown = computed(
      () => value.value !== undefined && (value.value !== null || schema.value.format === 'json'),
    );

    const start = (): FormState => {
      const started = startForm(spec.value, value.value);
      // a default is not the current value
      return isKnown.value ? started : { ...started, draft: { kind: 'absent' } };
    };
    const state = shallowRef(start());
    watch([schema, value], () => {
      state.value = start();
    });

    const isBlocked = (): boolean =>
      props.disabled !== undefined || props.pending === true || !isLive.value;
    /** Sends the value of `from` when it has no issue. */
    const send = (from: FormState): FormState => {
      const submitted = submitForm(spec.value, from);
      if (submitted.value === undefined) return submitted.state;
      emit('change', submitted.value);
      return { ...submitted.state, tried: false };
    };
    const sendTyped = (): void => {
      if (!isBlocked()) state.value = send(state.value);
    };
    const edit = (now: DraftEdit): void => {
      const edited = editForm(spec.value, state.value, [], now);
      if (now.kind !== 'pick') {
        state.value = edited;
      } else if (!isBlocked()) {
        // what was picked is shown once the caller gives it back
        state.value = { ...send(edited), draft: state.value.draft };
      }
    };

    /** Why it is disabled, beside a picker; the Set button says it itself. */
    const drawGate = (): VNode | undefined =>
      props.disabled === undefined || props.disabled.kind === 'text'
        ? undefined
        : h(GatingMarker, { gate: props.disabled });
    const drawSend = (): readonly VNode[] => [
      // with it the browser submits on Enter; `ActionButton` is no submit button
      h('button', { type: 'submit', hidden: true }),
      h(ActionButton, {
        look: 'outline',
        label: text({ en: 'Set' }),
        busy: props.pending === true ? text({ en: 'Setting…' }) : undefined,
        disabled: props.disabled,
        onClick: sendTyped,
      }),
    ];

    const drawControl = (input: InputControl): VNode => {
      const isPicked = isPicker(input);
      const isPending = props.pending === true;
      const { disabled } = props;
      const errors = state.value.ownIssues.map((placed) => issueText(placed, text));
      return h(
        resolveComponent('UFormField'),
        {
          label: props.labelHidden === true ? undefined : props.label,
          error: errors.length === 0 ? undefined : errors.join(' · '),
          help: isPicked && disabled?.kind === 'text' ? disabled.text : undefined,
        },
        {
          default: () =>
            h('div', { class: 'flex items-center gap-2' }, [
              drawInput({
                control: input,
                schema: schema.value,
                draft: state.value.draft,
                ...(props.labelHidden === true ? { name: props.label } : {}),
                disabled: disabled !== undefined || (isPicked && isPending),
                loading: isPending,
                refs: refs.value,
                text,
                onEdit: edit,
              }),
              // off and "no value yet" look different (34-02-02 §9.4)
              input.kind === 'switch' && !isKnown.value
                ? h('span', { class: 'text-muted' }, '—')
                : undefined,
              ...(isPicked ? [drawGate()] : drawSend()),
            ]),
        },
      );
    };

    return () => {
      const input = control.value;
      // the schema is of a single value, so it always is one
      if (!isInputControl(input)) return undefined;
      return h(
        'form',
        {
          novalidate: true,
          onSubmit: (event: Event) => {
            event.preventDefault();
            sendTyped();
          },
        },
        // a control in a modal is outside the fieldset of the frame (34 §3)
        h('fieldset', { class: 'contents', disabled: !isLive.value }, [drawControl(input)]),
      );
    };
  },
  {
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
  },
);
