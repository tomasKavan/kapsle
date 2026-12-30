import { Values, type ValueType } from '@kapsle/module-sdk';

import { issueValue } from './issue-value.js';

// The arguments and results of the config methods (03 §2.4). The body of an entry is open, so no
// schema describes it.

const entries = Values.record(Values.json());

const entryChanges = Values.optional(
  Values.struct({
    set: Values.optional(entries),
    remove: Values.optional(Values.array(Values.string())),
  }),
);

const plan = Values.record(Values.string({ enumValues: ['start', 'stop', 'change', 'links'] }));

const issues = Values.array(issueValue);

/** `Changeset`. */
export const changesetValue: ValueType<unknown> = Values.struct({
  baseRevision: Values.uint32(),
  drivers: entryChanges,
  apis: entryChanges,
});

/** What `validate` answers. */
export const validationValue: ValueType<unknown> = Values.struct({ issues, plan });

/** `ApplyResult`. */
export const applyResultValue: ValueType<unknown> = Values.union('outcome', {
  applied: Values.struct({ revision: Values.uint32(), plan }),
  invalid: Values.struct({ issues }),
});

/** What `revisions` answers. */
export const revisionListValue: ValueType<unknown> = Values.array(
  Values.struct({
    revision: Values.uint32(),
    at: Values.timestamp(),
    changed: Values.array(Values.string()),
  }),
);

/** `DynamicFile`. */
export const dynamicFileValue: ValueType<unknown> = Values.struct({
  revision: Values.uint32(),
  drivers: entries,
  apis: entries,
});
