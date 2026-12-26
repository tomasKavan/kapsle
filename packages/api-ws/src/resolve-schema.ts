import {
  checkValue,
  resolveText,
  type LanguageTag,
  type LocalizedText,
  type Value,
} from '@kapsle/module-sdk';

import { isMembers, mapMembers, type Members } from './members.js';

function isTextRecord(value: Value): value is Exclude<LocalizedText, string> {
  return isMembers(value) && checkValue({ type: 'primitive', format: 'text' }, value).length === 0;
}

/** A `LocalizedText` in one language of `langs`; anything else as it is. */
export function localize(value: Value, langs: readonly LanguageTag[]): Value {
  return isTextRecord(value) ? resolveText(value, langs) : value;
}

/** A `ValueSchema` with its annotations, at any depth, in one language (32 §4). */
export function resolveSchema(schema: Value, langs: readonly LanguageTag[]): Value {
  if (!isMembers(schema)) return schema;
  const nested = (inner: Value): Value => resolveSchema(inner, langs);
  const each = (inner: Value, change: (member: Value) => Value): Value =>
    isMembers(inner) ? mapMembers(inner, change) : inner;
  const member = (value: Value, key: string): Value => {
    switch (key) {
      case 'label':
      case 'hint':
      case 'helpMd':
        return localize(value, langs);
      case 'enumLabels':
        return each(value, (text) => localize(text, langs));
      case 'items':
      case 'values':
        return nested(value);
      case 'fields':
      case 'variants':
        return each(value, nested);
      default:
        return value;
    }
  };
  const members: Members = schema;
  return mapMembers(members, member);
}
