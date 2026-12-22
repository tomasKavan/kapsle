import { checkPrimitive } from './check-primitive.js';
import { isValueArray } from './is-value-array.js';
import { isValueObject } from './is-value-object.js';
import type { Issue } from './issue.js';
import { issueMessage, type IssueMessageRequest } from './issue-message.js';
import type { Value } from './value.js';
import type { RecordSchema, StructSchema, UnionSchema, ValueSchema } from './value-schema.js';

type Path = Issue['path'];

interface Context {
  readonly binding: boolean;
  readonly report: (path: Path, request: IssueMessageRequest) => void;
}

/**
 * Checks data against a schema and returns every issue at once.
 *
 * @param opts.limits `binding` also reports limits and unknown fields (06 §5.1). Default `advisory`.
 */
export function checkValue(
  schema: ValueSchema,
  wire: Value,
  opts?: { limits?: 'advisory' | 'binding' },
): Issue[] {
  const issues: Issue[] = [];
  const report: Context['report'] = (path, request) => {
    issues.push({ path, code: request.code, message: issueMessage(request) });
  };
  check(schema, wire, [], { binding: opts?.limits === 'binding', report });
  return issues;
}

function check(schema: ValueSchema, wire: Value, path: Path, context: Context): void {
  if (schema.type !== 'void' && schema.sensitive === true && isSecretRef(wire)) return;
  switch (schema.type) {
    case 'primitive':
      for (const request of checkPrimitive(schema, wire, context.binding)) {
        context.report(path, request);
      }
      return;
    case 'array':
      if (!isValueArray(wire)) {
        context.report(path, { code: 'type' });
        return;
      }
      checkLength(schema.maxLength, wire.length, path, context);
      wire.forEach((item, index) => {
        check(schema.items, item, [...path, index], context);
      });
      return;
    case 'record':
      checkRecord(schema, wire, path, context);
      return;
    case 'struct':
      checkStruct(schema, wire, path, context);
      return;
    case 'union':
      checkUnion(schema, wire, path, context);
      return;
    case 'void':
      if (wire !== null) context.report(path, { code: 'type' });
      return;
  }
}

function isSecretRef(wire: Value): boolean {
  return (
    isValueObject(wire) && Object.keys(wire).length === 1 && typeof wire['$secret'] === 'string'
  );
}

function checkLength(
  maxLength: number | undefined,
  length: number,
  path: Path,
  context: Context,
): void {
  if (context.binding && maxLength !== undefined && length > maxLength) {
    context.report(path, { code: 'max-length', limit: maxLength });
  }
}

function checkRecord(schema: RecordSchema, wire: Value, path: Path, context: Context): void {
  if (!isValueObject(wire)) {
    context.report(path, { code: 'type' });
    return;
  }
  const entries = Object.entries(wire);
  checkLength(schema.maxLength, entries.length, path, context);
  for (const [key, value] of entries) {
    const at = [...path, key];
    if (schema.keys !== undefined) {
      // A key is limited the way a string value is.
      check({ type: 'primitive', format: 'string', ...schema.keys }, key, at, context);
    }
    check(schema.values, value, at, context);
  }
}

function checkStruct(schema: StructSchema, wire: Value, path: Path, context: Context): void {
  if (!isValueObject(wire)) {
    context.report(path, { code: 'type' });
    return;
  }
  for (const [name, field] of Object.entries(schema.fields)) {
    const member = Object.hasOwn(wire, name) ? wire[name] : undefined;
    if (member !== undefined) {
      check(field, member, [...path, name], context);
    } else if (field.type === 'void' || (field.default === undefined && field.optional !== true)) {
      context.report([...path, name], { code: 'required' });
    }
  }
  if (!context.binding) return;
  for (const name of Object.keys(wire)) {
    if (!Object.hasOwn(schema.fields, name)) {
      context.report([...path, name], { code: 'unknown-field' });
    }
  }
}

function checkUnion(schema: UnionSchema, wire: Value, path: Path, context: Context): void {
  if (!isValueObject(wire)) {
    context.report(path, { code: 'type' });
    return;
  }
  const tag = Object.hasOwn(wire, schema.tag) ? wire[schema.tag] : undefined;
  const variant =
    typeof tag === 'string' && Object.hasOwn(schema.variants, tag)
      ? schema.variants[tag]
      : undefined;
  if (variant === undefined) {
    context.report([...path, schema.tag], { code: 'union-tag' });
    return;
  }
  // The tag belongs to the union, unless the variant declares it too.
  const declaresTag = variant.type === 'struct' && Object.hasOwn(variant.fields, schema.tag);
  const members = declaresTag
    ? wire
    : Object.fromEntries(Object.entries(wire).filter(([name]) => name !== schema.tag));
  check(variant, members, path, context);
}
