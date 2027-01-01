import type { DutName } from '@kapsle/rig';

import type { LastGreen } from './last-green.ts';
import { createPublicText, type PublicText } from './public-text.ts';
import { nameOfFailure, type RedFailure } from './red-failure.ts';
import type { AnalysedCause } from './rig-analysis.ts';
import { createRedact, unreadNames } from './rig-redact.ts';
import type { FileAttempt, FileResult, Reading, RigResults } from './rig-results.ts';

/** The limit of GitHub. */
const MAX_TITLE = 256;
/**
 * What each part may have. Together they stay below the 65536 characters GitHub takes, with room for
 * our own lines.
 */
const MAX = {
  messages: 20_000,
  problems: 4_000,
  evidence: 15_000,
  analysis: 10_000,
  recommendation: 8_000,
};
const JOURNAL_LINES = 20;

/** One Bug: what failed for one reason. */
export interface BugCause {
  /** At least one. */
  readonly failures: readonly RedFailure[];
  /** `undefined` when the Analyst did not name it. */
  readonly analysed: AnalysedCause | undefined;
}

export interface BugText {
  title(cause: BugCause): string;
  /** @param rest causes that get no Bug of their own; they are listed */
  body(cause: BugCause, rest?: readonly BugCause[]): string;
}

/** What the Bugs of a run have in common. */
export interface BugFacts {
  readonly results: RigResults;
  /** The text of the journal of each DUT. */
  readonly journals: ReadonlyMap<DutName, Reading<string>>;
  readonly lastGreen: LastGreen;
}

/** The hidden first line of a Bug, by which the next run finds it. */
export const causeLineOf = ({ failures }: BugCause): string =>
  `<!-- rig-cause: ${[...new Set(failures.map(nameOfFailure))].sort().join(' ')} -->`;

/**
 * Writes the text of the Bugs, in the form of test-rig/03 §6. When a host name or a serial number is
 * not known, no text from outside is in it.
 */
export function createBugText({ results, journals, lastGreen }: BugFacts): BugText {
  const text = createPublicText(createRedact(results.hide));
  const unread = unreadNames(results.hide);
  const isPublic = unread.length === 0;

  return {
    title: (cause) => {
      const given = isPublic ? text.line(cause.analysed?.title ?? '', MAX_TITLE) : '';
      return given === '' ? text.line(ownTitle(cause), MAX_TITLE) : given;
    },
    body: (cause, rest = []) => {
      const { failures } = cause;
      const parts = [
        causeLineOf(cause),
        '## Failed',
        failures.map(headlineOf).join('\n'),
        commitLine(results.commit.sha, lastGreen),
        ...(isPublic ? messagesOf(failures, results.problems, text) : []),
        ...restList(rest),
        '## Evidence',
      ];
      if (!isPublic) {
        if (results.problems.length > 0) parts.push('The rig itself had a problem too.');
        parts.push(
          `The messages and logs are only in the private archive of the run. They may hold what could not be read and so cannot be replaced: ${unread.join(', ')}.`,
        );
      } else if (cause.analysed === undefined) {
        parts.push(...journalsOf(failures, journals, text));
      } else {
        const { evidence, analysis, recommendation } = cause.analysed;
        parts.push(
          text.block(evidence, MAX.evidence),
          '## Analysis',
          text.markdown(analysis, MAX.analysis),
          '## Recommendation',
          text.markdown(recommendation, MAX.recommendation),
        );
      }
      return `${parts.join('\n\n')}\n`;
    },
  };
}

const ownTitle = ({ failures }: BugCause): string =>
  `Rig: ${failures
    .map((one) => (one.kind === 'dut' ? one.dut : `${nameOfFailure(one)} on ${one.dut}`))
    .join(', ')} failed`;

function headlineOf(failure: RedFailure): string {
  if (failure.kind === 'dut') return `${failure.dut} — could not be used or cleaned`;
  const { result, attempts } = failure.result;
  const red = attempts.filter(({ green }) => !green).length;
  const count = `${String(red)} of ${String(attempts.length)}`;
  return `\`${nameOfFailure(failure)}\` on ${failure.dut} — ${result} (${count})`;
}

function commitLine(sha: string, lastGreen: LastGreen): string {
  return `Commit ${sha} · last green ${greenOf(lastGreen)}`;
}

function greenOf(lastGreen: LastGreen): string {
  switch (lastGreen.kind) {
    case 'commit':
      return lastGreen.sha;
    case 'none':
      return 'none yet';
    case 'unknown':
      return 'unknown, GitHub did not tell it';
  }
}

/** One code block for each failure, and one for what failed outside the DUTs. */
function messagesOf(
  failures: readonly RedFailure[],
  problems: readonly string[],
  text: PublicText,
): readonly string[] {
  const max = Math.floor(MAX.messages / failures.length);
  const blocks = failures.map((one) => {
    const message = one.kind === 'dut' ? one.problem : messageOfFile(one.result);
    const block = text.block(message, max);
    return failures.length === 1 ? block : `${nameOfFailure(one)} on ${one.dut}:\n\n${block}`;
  });
  if (problems.length === 0) return blocks;
  return [...blocks, 'The rig itself:', text.block(problems.join('\n'), MAX.problems)];
}

/** Both attempts often fail in the same way; then it is there once. */
const messageOfFile = ({ attempts }: FileResult): string =>
  [...new Set(attempts.map(messageOfAttempt))].filter((one) => one !== '').join('\n\n');

function messageOfAttempt(attempt: FileAttempt): string {
  if (attempt.green) return '';
  const { failedTests, problem } = attempt;
  const tests = failedTests.map(({ title, message }) => `${title}\n${message}`);
  return [...tests, ...(problem === undefined ? [] : [problem])].join('\n\n');
}

function restList(rest: readonly BugCause[]): readonly string[] {
  if (rest.length === 0) return [];
  const lines = rest.map(({ failures }) => `- ${failures.map(headlineOf).join(' · ')}`);
  return [`Other causes of this run, without a Bug of their own:\n\n${lines.join('\n')}`];
}

function journalsOf(
  failures: readonly RedFailure[],
  journals: BugFacts['journals'],
  text: PublicText,
): readonly string[] {
  const duts = [...new Set(failures.map(({ dut }) => dut))];
  const max = Math.floor(MAX.evidence / duts.length);
  return duts.flatMap((dut) => {
    const journal = journals.get(dut) ?? { ok: false, reason: 'the run has none' };
    if (!journal.ok) {
      return [`The journal of ${dut} could not be read:`, text.block(journal.reason, max)];
    }
    const end = journal.value.trimEnd().split('\n').slice(-JOURNAL_LINES).join('\n');
    return [`The end of the journal of ${dut}:`, text.block(end, max, 'end')];
  });
}
