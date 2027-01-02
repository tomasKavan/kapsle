import type { Issue, Value, ValueSchema } from '@kapsle/client';

import { checkDraft, type FormLimits } from './check-draft.js';
import { draftOf, type Draft } from './draft.js';
import { draftPart, isSelector, type DraftPart } from './draft-part.js';
import { editDraft, type DraftEdit, type FieldPath } from './edit-draft.js';
import { placeIssues, type PlacedIssue } from './place-issues.js';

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
  return { draft: draftOf(spec.schema, value), tried: false, ownIssues: [], serverIssues: [] };
}

/** After an edit: checked again. The server's issues on that field, and inside it, are gone. */
export function editForm(
  spec: FormSpec,
  state: FormState,
  at: FieldPath,
  edit: DraftEdit,
): FormState {
  const draft = editDraft(spec.schema, state.draft, at, edit);
  // another variant has other fields, so a pick changes the whole union
  const isPick = isAtSelector({ schema: spec.schema, draft: state.draft }, at);
  const changed = isPick ? at.slice(0, -1) : at;
  return {
    draft,
    tried: state.tried,
    ownIssues: state.tried ? issuesOf(spec, draft) : [],
    serverIssues: state.serverIssues.filter((it) => !isInside(it.at, changed)),
  };
}

/** After an answer of the server. Its issues replace the earlier ones. */
export function answerForm(spec: FormSpec, state: FormState, issues: readonly Issue[]): FormState {
  return { ...state, serverIssues: placeIssues(spec.schema, state.draft, issues) };
}

/** What a try to submit gives. */
export interface SubmittedForm {
  readonly state: FormState;
  /** Absent when the form has an issue of its own. */
  readonly value?: Value;
}

/** A try to submit. The server's issues are gone: the server checks the new value again. */
export function submitForm(spec: FormSpec, state: FormState): SubmittedForm {
  const checked = checkDraft(spec.schema, state.draft, spec.limits);
  const tried = { draft: state.draft, tried: true, serverIssues: [] };
  return checked.ok
    ? { state: { ...tried, ownIssues: [] }, value: checked.value }
    : { state: { ...tried, ownIssues: checked.issues } };
}

function issuesOf({ schema, limits }: FormSpec, draft: Draft): readonly PlacedIssue[] {
  const checked = checkDraft(schema, draft, limits);
  return checked.ok ? [] : checked.issues;
}

const isInside = (at: FieldPath, field: FieldPath): boolean =>
  field.every((step, i) => at[i] === step);

function isAtSelector(form: DraftPart, at: FieldPath): boolean {
  const around = at
    .slice(0, -1)
    .reduce<DraftPart | undefined>((part, step) => part && draftPart(part, step), form);
  return around !== undefined && isSelector(around, at.at(-1));
}
