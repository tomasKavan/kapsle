import type { ValueSchema } from '@kapsle/client';

/** Whether the api fills this member with the caller (29 §5), so it is not in a form. */
export function isActor(schema: ValueSchema): boolean {
  return schema.type !== 'void' && schema.actor === true;
}
