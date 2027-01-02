import { PageBlock, SchemaForm, useInspector, ValueControl } from '@kapsle/ui-sdk';
import { h, ref } from 'vue';

/** What the forms and controls of all views sent, the last one last. It outlives a view. */
const sent = ref([]);
const send = (value) => {
  sent.value = [...sent.value, value];
};

const page = (title, ...children) =>
  h(PageBlock, () => [
    h('h2', title),
    ...children,
    h('section', { 'aria-label': 'sent' }, JSON.stringify(sent.value)),
  ]);
const button = (label, onClick) => h('button', { type: 'button', onClick }, label);

const text = (label, more) => ({ type: 'primitive', format: 'string', label, ...more });
const number = (format, label, more) => ({ type: 'primitive', format, label, ...more });
const struct = (fields, more) => ({ type: 'struct', fields, ...more });

const DEVICE = struct({
  name: text(
    { en: 'Name', cs: 'Název' },
    { hint: { en: 'Shown in the list', cs: 'Je vidět v seznamu' } },
  ),
  level: number('float32', 'Level', { unit: '%', max: 100 }),
  active: { type: 'primitive', format: 'bool', label: 'Active' },
  speed: number('uint16', 'Speed', {
    enumValues: [1, 2],
    enumLabels: { 1: { en: 'Slow', cs: 'Pomalu' }, 2: { en: 'Fast', cs: 'Rychle' } },
  }),
  transport: struct({ host: text('Host'), port: number('uint16', 'Port') }, { label: 'Transport' }),
  output: {
    type: 'union',
    label: 'Output',
    tag: 'mode',
    variants: {
      voltage: struct({ volts: number('float32', 'Volts') }),
      current: struct({ amps: number('float32', 'Amps') }),
    },
  },
  room: text('Room', { optional: true, ref: { type: 'acme.room' } }),
  password: text('Password', { sensitive: true }),
});

const TAKEN = {
  path: ['name'],
  code: 'rule',
  rule: 'taken',
  message: { en: 'The name is taken' },
};

/** A struct with a union. Its buttons put it in the states a caller can. */
export const deviceForm = {
  setup() {
    const { nav } = useInspector();
    const issues = ref([]);
    const disabled = ref(undefined);
    const busy = ref(undefined);
    const renders = ref(0);

    return () =>
      page(
        'Device',
        h(SchemaForm, {
          schema: DEVICE,
          // a new object each time, as a caller that computes it gives
          value: { password: { $secret: 'k7f3q2mxa9' } },
          limits: 'binding',
          issues: issues.value,
          driverId: 'rooms',
          submitLabel: 'Save',
          disabled: disabled.value,
          busy: busy.value,
          onSubmit: send,
        }),
        h('p', `Renders: ${renders.value}`),
        button('Render again', () => (renders.value += 1)),
        button('Refuse the name', () => (issues.value = [TAKEN])),
        button('Disable the form', () => (disabled.value = { kind: 'text', text: 'Not now' })),
        button('Wait for the answer', () => (busy.value = 'Saving…')),
        button('Leave the page', () => nav.to('array')),
      );
  },
};

/** The items have no label of their own. */
export const arrayForm = {
  setup: () => () =>
    page(
      'An array',
      h(SchemaForm, {
        schema: struct({
          names: {
            type: 'array',
            label: 'Names',
            items: { type: 'primitive', format: 'string' },
          },
        }),
        limits: 'binding',
        submitLabel: 'Save',
        onSubmit: send,
      }),
    ),
};

export const recordForm = {
  setup: () => () =>
    page(
      'A record',
      h(SchemaForm, {
        schema: struct({
          rates: { type: 'record', label: 'Rates', values: number('uint16', 'Interval') },
        }),
        value: { rates: { fast: 100, medium: 500 } },
        limits: 'binding',
        submitLabel: 'Save',
        onSubmit: send,
      }),
    ),
};

/** Values that act at once. */
export const controls = {
  setup() {
    const relay = ref(false);
    const level = ref(5);
    return () =>
      page(
        'Controls',
        h(ValueControl, {
          schema: { type: 'primitive', format: 'bool' },
          value: relay.value,
          limits: 'binding',
          label: 'Relay',
          onChange: (value) => {
            relay.value = value;
            send(value);
          },
        }),
        h(ValueControl, {
          schema: number('float32', undefined, { unit: 'V', max: 10 }),
          value: level.value,
          limits: 'binding',
          label: 'Level',
          onChange: (value) => {
            level.value = value;
            send(value);
          },
        }),
      );
  },
};
