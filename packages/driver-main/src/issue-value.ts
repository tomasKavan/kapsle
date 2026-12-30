import { Values, type ValueType } from '@kapsle/module-sdk';

/** `Issue` as it is declared (06 §5). */
export const issueValue: ValueType<unknown> = Values.struct({
  path: Values.array(Values.json()),
  code: Values.string(),
  message: Values.text(),
  rule: Values.optional(Values.string()),
});
