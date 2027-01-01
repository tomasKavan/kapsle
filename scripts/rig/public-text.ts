import { stripVTControlCharacters } from 'node:util';

import type { Redact } from './rig-redact.ts';

/**
 * Makes text from outside fit for a public issue (test-rig/03 §6). Each function redacts first and
 * then cuts to `max` characters.
 */
export interface PublicText {
  /** A code block that the text cannot leave. */
  block(text: string, max: number, keep?: 'start' | 'end'): string;
  /** Markdown that mentions nobody and hides nothing of what follows it. */
  markdown(text: string, max: number): string;
  /** One line, for a title. */
  line(text: string, max: number): string;
}

/** A longer run is shortened: the fence has to be longer still, and would fill the Bug. */
const MAX_BACKTICKS = 15;
const MORE = '…';

export function createPublicText(redact: Redact): PublicText {
  // the codes of colours first: they would touch a value, and its form is then not seen
  const clean = (text: string): string =>
    redact(stripVTControlCharacters(text).replace(/[^\P{Cc}\n\t]/gu, ''));

  return {
    block: (text, max, keep = 'start') => {
      const inside = cut(clean(text).trimEnd(), max, keep).replace(/`{16,}/g, (run) =>
        run.slice(0, MAX_BACKTICKS),
      );
      const runs = inside.match(/`+/g) ?? [];
      const fence = '`'.repeat(1 + runs.reduce((most, run) => Math.max(most, run.length), 2));
      return `${fence}text\n${inside}\n${fence}`;
    },
    markdown: (text, max) => closeBlock(cut(withoutMentions(clean(text)).trim(), max, 'start')),
    line: (text, max) =>
      cut(withoutMentions(clean(text)).replace(/\s+/g, ' ').trim(), max, 'start'),
  };
}

function cut(text: string, max: number, keep: 'start' | 'end'): string {
  if (text.length <= max) return text;
  const size = max - MORE.length;
  // the cut may leave one half of a surrogate pair
  return keep === 'start'
    ? `${text.slice(0, size).replace(/[\uD800-\uDBFF]$/, '')}${MORE}`
    : `${MORE}${text.slice(-size).replace(/^[\uDC00-\uDFFF]/, '')}`;
}

/** An invisible space after `@`, also when an entity stands for it. A comment would hide the rest. */
const withoutMentions = (text: string): string =>
  text
    .replace(/@(?=[a-z0-9])/gi, '@\u200b')
    .replace(/&(?=#|commat;)/gi, '&amp;')
    .replaceAll('<!--', '&lt;!--');

/** Ends a code block that is still open, as CommonMark reads it. */
function closeBlock(text: string): string {
  let open = '';
  for (const line of text.split('\n')) {
    const [, run = '', rest = ''] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (open !== '') {
      if (run.startsWith(open) && rest.trim() === '') open = '';
    } else if (run.startsWith('~') || !rest.includes('`')) {
      open = run;
    }
  }
  return open === '' ? text : `${text}\n${open}`;
}
