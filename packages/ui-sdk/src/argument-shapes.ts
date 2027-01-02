/** What a plugin gives its host, as zod shapes (34-02-03 §5). `undefined` counts as absent. */
import { checkValue, type Value } from '@kapsle/client';
import { z } from 'zod';

import type { NotificationSpec } from './notification-spec.js';

type Mode = NotificationSpec['mode'];

const wire = z.custom<Value>();

const text = z.custom(
  (value) => checkValue({ type: 'primitive', format: 'text' }, wire.parse(value)).length === 0,
  'not a text with `en`',
);
const tone = z.enum(['primary', 'success', 'warning', 'error', 'info', 'neutral']);
const primary = z.literal(true).optional();

const pageAction = z.object({
  id: z.string(),
  label: text,
  icon: z.string().optional(),
  primary,
  run: z.custom((value) => typeof value === 'function', 'not a function'),
});

const notification = z.object({
  mode: z.enum(['flash', 'confirm', 'sticky']),
  tone,
  title: text,
  body: text.optional(),
  origin: text.optional(),
  to: z.string().optional(),
  actions: z.array(z.object({ id: z.string(), label: text, primary })).optional(),
  progress: z
    .custom(
      (value) => value === 'spinner' || (typeof value === 'number' && value >= 0 && value <= 1),
      'not `spinner` or a number from 0 to 1',
    )
    .optional(),
});
const notificationPatch = notification.partial();

/** Refuses what a notification of `mode` may not have. */
function refuseOutsideMode(
  mode: Mode,
  { progress, actions }: z.infer<typeof notificationPatch>,
  ctx: z.RefinementCtx,
): void {
  const refuse = (member: string): void => {
    ctx.addIssue({ code: 'custom', path: [member], message: `not allowed on a ${mode}` });
  };
  if (progress !== undefined && mode === 'flash') refuse('progress');
  if (actions !== undefined && mode !== 'confirm') refuse('actions');
}

/** By the call, as the error names it. */
export const argumentShapes: {
  readonly notify: z.ZodType;
  readonly confirm: z.ZodType;
  readonly 'menu.setLabel': z.ZodType;
  readonly 'page.title': z.ZodType;
  readonly 'page.crumbs': z.ZodType;
  readonly 'page.actions': z.ZodType;
  readonly 'page.banner': z.ZodType;
} = {
  notify: notification.superRefine((spec, ctx) => {
    refuseOutsideMode(spec.mode, spec, ctx);
  }),
  confirm: z.object({
    title: text,
    body: text.optional(),
    details: z.array(z.object({ label: text, value: z.string() })).optional(),
    tone: tone.optional(),
    confirmLabel: text.optional(),
  }),
  'menu.setLabel': text,
  'page.title': text,
  'page.crumbs': z.array(z.object({ label: text, to: z.string().optional() })),
  'page.actions': z.array(pageAction),
  'page.banner': z.object({ tone, text, action: pageAction.optional() }),
};

/** Of `update` of a notification that is shown with `mode`. */
export function patchShape(mode: Mode): z.ZodType {
  return notificationPatch.superRefine((patch, ctx) => {
    refuseOutsideMode(patch.mode ?? mode, patch, ctx);
  });
}
