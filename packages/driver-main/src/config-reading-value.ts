import { Values, type ValueType } from '@kapsle/module-sdk';

const issue = Values.struct({
  path: Values.array(Values.json()),
  code: Values.string(),
  message: Values.text(),
  rule: Values.optional(Values.string()),
});

const entryView = Values.struct({
  source: Values.string({ enumValues: ['static', 'dynamic'] }),
  state: Values.string({ enumValues: ['active', 'left-out'] }),
  // The body of an entry is open, so no schema describes it (03 §2.2).
  entry: Values.json(),
});

/** `ConfigReading` as it is declared (03 §2.3). */
export const configReadingValue: ValueType<unknown> = Values.struct({
  mode: Values.string({ enumValues: ['static', 'dynamic'] }),
  revision: Values.uint32(),
  drivers: Values.record(entryView),
  apis: Values.record(entryView),
  issues: Values.array(issue),
  reload: Values.optional(
    Values.struct({
      revision: Values.uint32(),
      phase: Values.string({ enumValues: ['prepare', 'commit', 'done', 'rejected'] }),
      results: Values.record(Values.string({ enumValues: ['ok', 'failed'] })),
    }),
  ),
});
