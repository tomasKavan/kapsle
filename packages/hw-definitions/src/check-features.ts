import type { Issue } from '@kapsle/module-sdk';
import { z } from 'zod';

import { ruleIssue } from './rule-issue.js';

const text = z.string().optional().catch(undefined);

const lenientFeature = z
  .object({
    kind: text,
    count: z.int().positive().optional().catch(undefined),
    group: text,
    label: z.unknown().optional(),
    labels: z.array(z.unknown()).optional().catch(undefined),
  })
  .catch({});

const lenientGroup = z.object({ id: text }).catch({});

/** `hw.kind`, `hw.group` and `hw.label` (38 §6). */
export function checkFeatures(
  features: readonly unknown[],
  groups: readonly unknown[],
): readonly Issue[] {
  const declared = new Set(groups.map((group) => lenientGroup.parse(group).id));
  return features.flatMap((feature, index) => {
    const { kind, count, group, label, labels } = lenientFeature.parse(feature);
    const issues: Issue[] = [];
    const report = (key: string, rule: string, message: string): void => {
      issues.push(ruleIssue(['features', index, key], rule, message));
    };
    if (kind !== undefined && !/^[^.]+\..+$/.test(kind)) {
      report('kind', 'hw.kind', 'A kind is <namespace>.<name>');
    }
    if (group !== undefined && !declared.has(group)) {
      report('group', 'hw.group', `Group "${group}" is not declared`);
    }
    if (labels !== undefined && label !== undefined) {
      report('labels', 'hw.label', 'Use either label or labels');
    }
    if (labels !== undefined && count !== undefined && labels.length !== count) {
      report('labels', 'hw.label', 'One label per channel is needed');
    }
    return issues;
  });
}
