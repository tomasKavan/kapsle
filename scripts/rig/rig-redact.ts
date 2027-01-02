import type { Hidden } from './rig-results.ts';

/** Gives the text without what must not be public. */
export type Redact = (text: string) => string;

interface Rule {
  /** With the flag `g`. */
  readonly pattern: RegExp;
  readonly placeholder: string;
}

const ADDRESS = '[address]';
const SENSOR = '[sensor]';
const HEX = '[0-9a-f]';
/** The groups of an IPv6 address on one side of `::`. */
const GROUPS = `${HEX}{1,4}(?::${HEX}{1,4}){0,6}`;

/** What is found without a list. The borders keep longer numbers, such as a commit id. */
const FORMS: readonly Rule[] = [
  { placeholder: ADDRESS, pattern: /(?<!\d)\d{1,3}(?:\.\d{1,3}){3,}(?!\d)/g },
  {
    placeholder: ADDRESS,
    pattern: new RegExp(
      `(?<![0-9a-z])(?:${HEX}{1,4}(?::${HEX}{1,4}){7}|${GROUPS}::(?:${GROUPS})?|::${GROUPS})(?![0-9a-z])`,
      'gi',
    ),
  },
  {
    placeholder: ADDRESS,
    pattern: new RegExp(`(?<!${HEX})${HEX}{2}([:-])(?:${HEX}{2}\\1){4}${HEX}{2}(?!${HEX})`, 'gi'),
  },
  {
    // the family, 12 digits, and from some tools the checksum
    placeholder: SENSOR,
    pattern: new RegExp(`(?<!${HEX})${HEX}{2}[-.]${HEX}{12}(?:\\.?${HEX}{2})?(?!${HEX})`, 'gi'),
  },
  {
    // the same without a separator: kapsle writes 14 digits (16 §5), with the checksum it is 16
    placeholder: SENSOR,
    pattern: new RegExp(`(?<!${HEX})${HEX}{14}(?:${HEX}{2})?(?!${HEX})`, 'gi'),
  },
];

/**
 * Replaces what identifies the rig (test-rig/03 §6), in any letter case, a longer value before one
 * that is a part of it:
 *
 *     address         [address]   those of `hide`, a MAC also with `-`; any other by its form
 *     host name       [host]
 *     serial number   [serial]
 *     1-Wire ROM id   [sensor]    by its form: `28-…`, `28.…`, 14 or 16 hex digits
 *
 * Commit ids, times, issue numbers and the names of the rig, `MC.02.RO.21`, stay. Redact first and
 * cut after: half of a value is not found any more.
 */
export function createRedact(hide: Hidden): Redact {
  const rules: readonly Rule[] = [
    ...rulesOf(hide.addresses, ADDRESS),
    ...rulesOf(hide.hostNames, '[host]'),
    ...rulesOf(hide.serialNumbers, '[serial]'),
    ...FORMS,
  ];
  return (text) => {
    let done = '';
    let at = 0;
    for (const { from, to, placeholder } of joinOverlaps(rules.flatMap(spansIn(text)))) {
      done += text.slice(at, from) + placeholder;
      at = to;
    }
    return done + text.slice(at);
  };
}

/** An empty value is left out: it would be found everywhere. */
const rulesOf = (values: readonly string[], placeholder: string): readonly Rule[] =>
  values
    .map((value) => value.trim())
    .filter((value) => value !== '')
    .map((value) => ({ placeholder, pattern: new RegExp(sourceOf(value), 'gi') }));

/** A MAC also with `-` or nothing between its digits: Debian names a port `enx02000000ab02`. */
const sourceOf = (value: string): string =>
  /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/i.test(value)
    ? value.replaceAll(':', '[:-]?')
    : value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

interface Span {
  readonly from: number;
  readonly to: number;
  readonly placeholder: string;
  /** Of the longest value in it, which gives the placeholder. */
  readonly length: number;
}

const spansIn =
  (text: string) =>
  ({ pattern, placeholder }: Rule): readonly Span[] =>
    Array.from(text.matchAll(pattern), ({ index, 0: { length } }) => ({
      from: index,
      to: index + length,
      placeholder,
      length,
    }));

/** In the order of the text. Values that overlap become one, so none leaves a rest. */
function joinOverlaps(spans: readonly Span[]): readonly Span[] {
  const joined: Span[] = [];
  for (const span of spans.toSorted((a, b) => a.from - b.from)) {
    const last = joined.at(-1);
    if (last === undefined || span.from >= last.to) {
      joined.push(span);
    } else {
      const longer = span.length > last.length ? span : last;
      joined.pop();
      joined.push({ ...longer, from: last.from, to: Math.max(last.to, span.to) });
    }
  }
  return joined;
}

/**
 * The host names and serial numbers that could not be read: `serial number of MC.02`. With one, no
 * log line, test message or text of the Analyst may be posted, since nothing can find the value in
 * it. An address is no reason: it is found by its form. An error message in `hide.unread` is left out.
 */
export function unreadNames(hide: Hidden): readonly string[] {
  return hide.unread
    .filter((line) => !/^(?:IP|MAC) addresses of /.test(line))
    .map((line) => line.replace(/:.*$/s, ''));
}
