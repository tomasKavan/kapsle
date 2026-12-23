import type { ValueSchema } from '@kapsle/client';

import type { DeviceType, OptionalEndpointType } from './device.js';
import type { DeviceRef, FieldEntry, KindEntry } from './driver-kit-introspection.js';
import type { EndpointType } from './endpoint-types.js';

/** Whether the far device is of `type.kind` and every field of `type` is shape-compatible (09 §5). */
export function matchesDeviceType<
  F extends Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>,
>(ref: DeviceRef, kind: KindEntry, type: DeviceType<F>): boolean {
  if (ref.kind !== type.kind) return false;
  return Object.entries(type.fields).every(([name, field]) => {
    const optional = 'optional' in field;
    const far = Object.hasOwn(kind.fields, name) ? kind.fields[name] : undefined;
    if (far === undefined || ref.unbound?.includes(name) === true) return optional;
    return isCompatible(optional ? field.type : field, far);
  });
}

function isCompatible(ours: EndpointType<unknown, unknown, string>, far: FieldEntry): boolean {
  if (ours.shape !== far.shape) return false;
  if (ours.shape !== 'method' && ours.subscribe && !far.subscribe) return false;
  const schema = ours.shape === 'method' ? ours.resultSchema : ours.schema;
  const set = ours.shape === 'channel' ? ours.setSchema : undefined;
  const args = ours.shape === 'method' ? ours.argsSchema : undefined;
  return (
    isSameData(schema, far.schema) &&
    isSameData(set, far.setSchema) &&
    isSameData(args, far.argsSchema)
  );
}

function isSameData(ours: ValueSchema | undefined, far: ValueSchema | undefined): boolean {
  if (ours === undefined || far === undefined) return ours === far;
  return canonical(withoutTexts(ours)) === canonical(withoutTexts(far));
}

const TEXTS: readonly string[] = ['label', 'hint', 'helpMd', 'enumLabels'];

/** Drops the texts for people from every schema node; member and variant names stay. */
function withoutTexts(schema: ValueSchema): ValueSchema {
  if (schema.type === 'void') return schema;
  const data = <S extends object>(node: S): S => {
    const copy = { ...node };
    for (const key of TEXTS) Reflect.deleteProperty(copy, key);
    return copy;
  };
  switch (schema.type) {
    case 'primitive':
      return data(schema);
    case 'array':
      return { ...data(schema), items: withoutTexts(schema.items) };
    case 'record':
      return { ...data(schema), values: withoutTexts(schema.values) };
    case 'struct':
      return { ...data(schema), fields: eachWithoutTexts(schema.fields) };
    case 'union':
      return { ...data(schema), variants: eachWithoutTexts(schema.variants) };
  }
}

function eachWithoutTexts(
  schemas: Readonly<Record<string, ValueSchema>>,
): Record<string, ValueSchema> {
  return Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => [name, withoutTexts(schema)]),
  );
}

/** JSON with sorted keys, so that the order of keys does not matter. */
function canonical(schema: ValueSchema): string {
  return JSON.stringify(schema, (_key, value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value,
  );
}
