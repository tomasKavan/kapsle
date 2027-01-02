import type { ValueSchema } from '@kapsle/client';
import { h, resolveComponent, type VNode } from 'vue';

import type { useText } from '../kit/use-text.js';
import type { Draft } from './draft.js';
import { drawSelect } from './draw-select.js';
import type { DraftEdit } from './edit-draft.js';
import type { FormControl } from './form-control.js';
import { refOptions } from './ref-options.js';
import { RefSelect } from './ref-select.js';
import type { RefSource } from './ref-source.js';
import { shownEntry, type ShownEntry } from './shown-entry.js';
import { stepNumber } from './step-number.js';

/** A control of one value: no group of fields. */
export type InputControl = Exclude<
  FormControl,
  { readonly kind: 'struct' | 'union' | 'array' | 'record' | 'none' }
>;

const WITHOUT_INPUT: readonly string[] = ['struct', 'union', 'array', 'record', 'none'];

export const isInputControl = (control: FormControl): control is InputControl =>
  !WITHOUT_INPUT.includes(control.kind);

/** What an input shows and does. */
export interface InputSpec {
  readonly control: InputControl;
  readonly schema: ValueSchema;
  readonly draft: Draft;
  /** The name of the input when no label on the page gives it. */
  readonly name?: string;
  readonly disabled?: boolean;
  /** It waits for an answer. */
  readonly loading?: boolean;
  readonly refs: RefSource;
  readonly text: ReturnType<typeof useText>;
  readonly onEdit: (edit: DraftEdit) => void;
}

const NOTHING: ShownEntry = { text: '', isJson: false, isSet: false };

/** The input of one value. Its label, hint and error are of the `UFormField` around it. */
export function drawInput(spec: InputSpec): VNode {
  const { control, draft, onEdit, text } = spec;
  const { disabled = false, loading = false } = spec;
  const picked = draft.kind === 'value' ? draft.value : undefined;
  const entry = (): ShownEntry =>
    spec.schema.type === 'primitive' ? shownEntry(spec.schema, draft) : NOTHING;

  switch (control.kind) {
    case 'checkbox':
      return h(resolveComponent('UCheckbox'), {
        // nothing chosen looks different from "no"
        modelValue: typeof picked === 'boolean' ? picked : 'indeterminate',
        'aria-label': spec.name,
        disabled,
        'onUpdate:modelValue': (value: unknown) => {
          onEdit({ kind: 'pick', value: value === true });
        },
      });
    case 'switch':
      return h(resolveComponent('USwitch'), {
        modelValue: picked === true,
        'aria-label': spec.name,
        disabled,
        loading,
        'onUpdate:modelValue': (value: unknown) => {
          onEdit({ kind: 'pick', value: value === true });
        },
      });
    case 'select': {
      const choices = control.options.map(({ value, label }) => ({ id: value, label }));
      return drawSelect({
        // as of a ref: a value outside the set stays shown, marked
        options: refOptions({ ok: true, choices }, picked),
        value: picked,
        search: control.search,
        name: spec.name,
        disabled,
        loading,
        text,
        onPick: (value) => {
          onEdit({ kind: 'pick', value });
        },
      });
    }
    case 'ref':
      return h(RefSelect, {
        source: spec.refs,
        target: control.ref,
        value: picked,
        name: spec.name,
        disabled,
        loading,
        onPick: (value) => {
          onEdit({ kind: 'pick', value });
        },
      });
    case 'number': {
      const shown = entry().text;
      return drawLine(spec, shown, {
        unit: control.unit,
        // the number pad of a phone has no minus
        inputmode: control.min !== undefined && control.min >= 0 ? 'decimal' : undefined,
        onKeydown: (event: KeyboardEvent) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          const next = stepNumber(shown, control, event.key === 'ArrowUp' ? 1 : -1);
          if (next !== undefined) onEdit({ kind: 'type', text: next });
        },
      });
    }
    case 'text': {
      const { text: shown, isSet } = entry();
      return drawLine(spec, shown, {
        unit: control.unit,
        ...(control.secret
          ? {
              type: 'password',
              autocomplete: 'new-password',
              placeholder: isSet ? text({ en: '•••• set' }) : undefined,
            }
          : {}),
      });
    }
    case 'timestamp':
      // `step`: with seconds
      return drawLine(spec, entry().text, { type: 'datetime-local', step: 1 });
    case 'json':
      return drawJson(spec, entry().text);
    case 'localized-text': {
      const { text: shown, isJson } = entry();
      return isJson ? drawJson(spec, shown) : drawLine(spec, shown, {});
    }
  }
}

/** What `UInput` and `UTextarea` have in common. */
const typed = ({ name, disabled = false, onEdit }: InputSpec, shown: string) => ({
  class: 'w-full',
  modelValue: shown,
  'aria-label': name,
  disabled,
  'onUpdate:modelValue': (now: unknown) => {
    if (typeof now === 'string') onEdit({ kind: 'type', text: now });
  },
});

function drawLine(
  spec: InputSpec,
  shown: string,
  { unit, ...more }: { readonly unit?: string | undefined; readonly [attribute: string]: unknown },
): VNode {
  return h(
    resolveComponent('UInput'),
    {
      ...typed(spec, shown),
      ...more,
      // room for a unit longer than an icon
      ...(unit !== undefined && unit.length > 2 ? { ui: { base: 'pe-16' } } : {}),
    },
    unit === undefined ? {} : { trailing: () => h('span', { class: 'text-xs text-muted' }, unit) },
  );
}

const drawJson = (spec: InputSpec, shown: string): VNode =>
  h(resolveComponent('UTextarea'), {
    ...typed(spec, shown),
    ui: { base: 'font-mono text-mono' },
    rows: 4,
    spellcheck: 'false',
  });
