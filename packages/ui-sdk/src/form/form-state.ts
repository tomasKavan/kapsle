import type { Issue, Value, ValueSchema } from '@kapsle/client';

import { notImplemented } from '../not-implemented.js';
import type { FormLimits } from './check-draft.js';
import type { Draft } from './draft.js';
import type { DraftEdit, FieldPath } from './edit-draft.js';
import type { PlacedIssue } from './place-issues.js';

/** What a form is made for. */
export interface FormSpec {
  readonly schema: ValueSchema;
  readonly limits: FormLimits;
}

/** A form at one moment. */
export interface FormState {
  readonly draft: Draft;
  /** Whether the user tried to submit. */
  readonly tried: boolean;
  /** The form's own issues. Empty before the first try to submit (34-02-02 §9.3). */
  readonly ownIssues: readonly PlacedIssue[];
  /** The server's issues that still hold. Shown also before a try. */
  readonly serverIssues: readonly PlacedIssue[];
}

/** A form that was just opened. */
export function startForm(spec: FormSpec, value?: Value): FormState {
  return notImplemented('startForm', spec, value);
}

/** After an edit: checked again. The server's issues on that field, and inside it, are gone. */
export function editForm(
  spec: FormSpec,
  state: FormState,
  at: FieldPath,
  edit: DraftEdit,
): FormState {
  return notImplemented('editForm', spec, state, at, edit);
}

/** After an answer of the server. Its issues replace the earlier ones. */
export function answerForm(spec: FormSpec, state: FormState, issues: readonly Issue[]): FormState {
  return notImplemented('answerForm', spec, state, issues);
}

/** What a try to submit gives. */
export interface SubmittedForm {
  readonly state: FormState;
  /** Absent when the form has an issue of its own. */
  readonly value?: Value;
}

/** A try to submit. The server's issues are gone: the server checks the new value again. */
export function submitForm(spec: FormSpec, state: FormState): SubmittedForm {
  return notImplemented('submitForm', spec, state);
}
