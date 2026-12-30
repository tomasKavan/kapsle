import { Values, type ValueType } from '@kapsle/module-sdk';

import { issueValue } from './issue-value.js';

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
  issues: Values.array(issueValue),
  reload: Values.optional(
    Values.struct({
      revision: Values.uint32(),
      phase: Values.string({ enumValues: ['prepare', 'commit', 'done', 'rejected'] }),
      results: Values.record(Values.string({ enumValues: ['ok', 'failed'] })),
    }),
  ),
});
