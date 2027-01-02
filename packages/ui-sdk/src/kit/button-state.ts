import type { Gate } from './gate-look.js';

/** Why a button is disabled: a gate, shown as its marker, or words, shown as a tooltip. */
export type DisabledReason = Gate | { readonly kind: 'text'; readonly text: string };

/** What decides the state of a button. */
export interface ButtonCondition {
  readonly label: string;
  /** Present: the button is disabled. There is no way to disable it without a reason. */
  readonly disabled?: DisabledReason | undefined;
  /** Present: it waits for its answer. Its verb in -ing, "Applying…", shown instead of the label. */
  readonly busy?: string | undefined;
}

/** What a button shows. Only an `enabled` one can be clicked. */
export type ButtonState =
  | { readonly kind: 'enabled'; readonly label: string }
  | { readonly kind: 'busy'; readonly label: string }
  | { readonly kind: 'disabled'; readonly label: string; readonly reason: DisabledReason };

/** The state of a button (34-02-02 §9.1). One that waits is `busy`, also when it has a reason. */
export function buttonState(condition: ButtonCondition): ButtonState {
  const { label, disabled, busy } = condition;
  if (busy !== undefined) return { kind: 'busy', label: busy };
  if (disabled !== undefined) return { kind: 'disabled', label, reason: disabled };
  return { kind: 'enabled', label };
}
