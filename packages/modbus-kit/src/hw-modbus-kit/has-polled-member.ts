import type { ValueSchema } from '@kapsle/module-sdk';

/** Whether a struct anywhere in `schema` has a member named `polled` (12 §3). */
export function hasPolledMember(schema: ValueSchema): boolean {
  switch (schema.type) {
    case 'struct':
      return (
        Object.hasOwn(schema.fields, 'polled') || Object.values(schema.fields).some(hasPolledMember)
      );
    case 'union':
      return Object.values(schema.variants).some(hasPolledMember);
    case 'array':
      return hasPolledMember(schema.items);
    case 'record':
      return hasPolledMember(schema.values);
    case 'primitive':
    case 'void':
      return false;
  }
}
