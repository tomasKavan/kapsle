import type { useText } from '../kit/use-text.js';
import type { PlacedIssue } from './place-issues.js';

/**
 * The message of an issue. One that is deeper than the field that shows it names the rest of its
 * path: `scna: Unknown field`.
 */
export function issueText({ at, issue }: PlacedIssue, text: ReturnType<typeof useText>): string {
  const rest = issue.path.slice(at.length).join('.');
  return rest === '' ? text(issue.message) : `${rest}: ${text(issue.message)}`;
}
