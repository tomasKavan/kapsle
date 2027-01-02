import type { PrimitiveSchema, StructSchema, UnionSchema, ValueSchema } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { formControl, type FormControl, type FormField } from './form-control.js';

const STRING: PrimitiveSchema = { type: 'primitive', format: 'string' };
const BOOL: PrimitiveSchema = { type: 'primitive', format: 'bool' };
const UINT16: PrimitiveSchema = { type: 'primitive', format: 'uint16' };

const struct = (fields: StructSchema['fields']): StructSchema => ({ type: 'struct', fields });

/** The fields of a struct control. */
function fieldsOf(control: FormControl | undefined): readonly FormField[] {
  if (control?.kind !== 'struct') throw new Error(`not a struct: ${String(control?.kind)}`);
  return control.fields;
}

const namesOf = (control: FormControl | undefined): readonly string[] =>
  fieldsOf(control).map(({ name }) => name);

const OUTPUT: UnionSchema = {
  type: 'union',
  tag: 'mode',
  variants: {
    voltage: struct({ volts: UINT16 }),
    current: struct({ amps: UINT16, fused: BOOL }),
  },
};

describe('formControl', () => {
  it('[06 §4] [34-02-02 §9.3] a bool is a checkbox, and a switch when it acts at once', () => {
    expect(formControl(BOOL)).toEqual({ kind: 'checkbox' });
    expect(formControl(BOOL, 'on-submit')).toEqual({ kind: 'checkbox' });
    expect(formControl(BOOL, 'at-once')).toEqual({ kind: 'switch' });
  });

  it('[06 §4] [34-02-02 §9.3] a bool inside a form is a checkbox too', () => {
    expect(fieldsOf(formControl(struct({ on: BOOL })))[0]?.control).toEqual({ kind: 'checkbox' });
  });

  it.each([
    ...(['int8', 'int16', 'int32', 'int64', 'uint8', 'uint16', 'uint32', 'uint64'] as const),
    ...(['float32', 'float64'] as const),
  ])('[06 §4] %s is a number input with its unit, min, max and step', (format) => {
    const limits = { unit: 'mV', min: 0, max: 100, step: 5 };

    expect(formControl({ type: 'primitive', format, ...limits })).toEqual({
      kind: 'number',
      ...limits,
    });
    expect(formControl({ type: 'primitive', format })).toEqual({ kind: 'number' });
  });

  it('[06 §4] a string is a text input', () => {
    expect(formControl(STRING)).toMatchObject({ kind: 'text', secret: false });
    expect(formControl({ ...STRING, unit: '°C' })).toMatchObject({ kind: 'text', unit: '°C' });
  });

  it('[06 §4] a closed set of strings is a select with its labels', () => {
    const auto = { en: 'Automatic', cs: 'Automaticky' };

    expect(
      formControl({ ...STRING, enumValues: ['auto', 'off'], enumLabels: { auto, off: 'Off' } }),
    ).toEqual({
      kind: 'select',
      options: [
        { value: 'auto', label: auto },
        { value: 'off', label: 'Off' },
      ],
      search: false,
    });
  });

  it('[06 §4] a closed set of numbers is a select whose values are numbers', () => {
    const control = formControl({
      ...UINT16,
      enumValues: [9600, 19200],
      enumLabels: { '9600': 'Slow', '19200': 'Fast' },
    });

    expect(control).toMatchObject({
      kind: 'select',
      options: [
        { value: 9600, label: 'Slow' },
        { value: 19200, label: 'Fast' },
      ],
    });
  });

  it('[06 §4] an option without a label shows its value', () => {
    expect(formControl({ ...UINT16, enumValues: [1, 2] })).toMatchObject({
      options: [
        { value: 1, label: '1' },
        { value: 2, label: '2' },
      ],
    });
  });

  it.each([
    [10, false],
    [11, true],
  ])('[34-02-02 §9.3] a select of %i options has a search: %s', (count, search) => {
    const enumValues = Array.from({ length: count }, (_, i) => `option ${String(i)}`);

    expect(formControl({ ...STRING, enumValues })).toMatchObject({ kind: 'select', search });
  });

  it('[06 §4] a struct has one input per field, in the order of the schema, also nested', () => {
    const control = formControl(
      struct({ zone: STRING, transport: struct({ port: UINT16, host: STRING }), active: BOOL }),
    );

    expect(namesOf(control)).toEqual(['zone', 'transport', 'active']);
    const nested = fieldsOf(control)[1]?.control;
    expect(namesOf(nested)).toEqual(['port', 'host']);
    expect(fieldsOf(nested).map((field) => field.control.kind)).toEqual(['number', 'text']);
  });

  it('[06 §4] a union has a selector for its tag, and the fields of each variant apart', () => {
    const control = formControl(OUTPUT);

    if (control.kind !== 'union') throw new Error(`not a union: ${control.kind}`);
    expect(control.tag).toMatchObject({
      name: 'mode',
      control: { kind: 'select', options: [{ value: 'voltage' }, { value: 'current' }] },
    });
    expect(namesOf(control.variants['voltage'])).toEqual(['volts']);
    expect(namesOf(control.variants['current'])).toEqual(['amps', 'fused']);
  });

  it('[06 §4] a variant that declares the tag itself does not show it again', () => {
    const control = formControl({
      type: 'union',
      tag: 'mode',
      variants: { voltage: struct({ mode: STRING, volts: UINT16 }) },
    });

    if (control.kind !== 'union') throw new Error(`not a union: ${control.kind}`);
    expect(control.tag.name).toBe('mode');
    expect(namesOf(control.variants['voltage'])).toEqual(['volts']);
  });

  it('[06 §4] an array is rows of its items', () => {
    expect(formControl({ type: 'array', items: UINT16 })).toMatchObject({
      kind: 'array',
      item: { control: { kind: 'number' } },
    });
    const ofStructs = formControl({ type: 'array', items: struct({ unit: UINT16 }) });
    if (ofStructs.kind !== 'array') throw new Error(`not an array: ${ofStructs.kind}`);
    expect(namesOf(ofStructs.item.control)).toEqual(['unit']);
  });

  it('[06 §4] a record is rows of a key and a value', () => {
    expect(formControl({ type: 'record', values: UINT16 })).toMatchObject({
      kind: 'record',
      value: { control: { kind: 'number' } },
    });
  });

  it('[06 §4] a ref is a select of its type and filter, on a string and on a number', () => {
    const ref = { type: 'acme.room', filter: { floor: 1 } };

    for (const schema of [STRING, UINT16]) {
      expect(formControl({ ...schema, ref })).toEqual({ kind: 'ref', ref });
    }
  });

  it('[06 §4] an array of a ref is rows of selects', () => {
    const ref = { type: 'acme.room' };

    expect(formControl({ type: 'array', items: { ...STRING, ref } })).toMatchObject({
      kind: 'array',
      item: { control: { kind: 'ref', ref } },
    });
  });

  it.each([
    ['json', 'json'],
    ['schema', 'json'],
    ['bytes', 'text'],
    ['tlv8', 'text'],
    ['timestamp', 'timestamp'],
    ['text', 'localized-text'],
  ] as const)('[06 §2] [34-02-02 §9.3] the format %s has the input %s', (format, kind) => {
    expect(formControl({ type: 'primitive', format })).toMatchObject({ kind });
  });

  it.each(['string', 'bytes'] as const)(
    '[06 §4] the input of a sensitive %s hides what is typed',
    (format) => {
      expect(formControl({ type: 'primitive', format, sensitive: true })).toMatchObject({
        kind: 'text',
        secret: true,
      });
    },
  );

  it('[06 §4] a member that the api fills with the caller has no input', () => {
    const actor: StructSchema = { ...struct({ realm: STRING }), optional: true, actor: true };

    expect(namesOf(formControl(struct({ actor, level: UINT16 })))).toEqual(['level']);
  });

  it('[34-02-02 §9.3] a field has its label and hint; without a label it is its name', () => {
    const label = { en: 'Sensor', cs: 'Čidlo' };
    const fields = fieldsOf(
      formControl(struct({ romId: { ...STRING, label, hint: 'On the bus' }, note: STRING })),
    );

    expect(fields[0]).toMatchObject({ name: 'romId', label, hint: 'On the bus' });
    expect(fields[1]).toMatchObject({ name: 'note', label: 'note', hint: undefined });
  });

  it('[34-02-02 §9.3] the selector of a union has a label', () => {
    expect(formControl(OUTPUT)).toMatchObject({ kind: 'union', tag: { label: 'mode' } });
  });

  it('[06 §4] a field tells whether its member may be left out', () => {
    const note: ValueSchema = { ...STRING, optional: true };

    expect(fieldsOf(formControl(struct({ note, name: STRING }))).map((it) => it.optional)).toEqual([
      true,
      false,
    ]);
  });
});
