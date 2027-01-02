import { describe, expect, it } from 'vitest';

import { checkHostArgument, type HostCall } from './check-host-argument.js';

/** A record without `en`. */
const NO_EN = { cs: 'Střecha' };
const run = (): void => undefined;

const FLASH = { mode: 'flash', tone: 'info', title: 'Saved' };
const STICKY = { ...FLASH, mode: 'sticky' };
const ASK = { ...FLASH, mode: 'confirm' };
const ADD = { id: 'add', label: 'Add' };
const ADD_PAGE = { ...ADD, run };
const BANNER = { tone: 'warning', text: 'No data for 5 min' };
const DETAIL = { label: 'Address', value: 'ext1:1.ro.01' };

/** What is wrong, the member the error names, and the argument. */
type Refused = readonly [what: string, member: string, argument: unknown];

/** The message starts with the call and the member, so a stub or another error does not pass. */
function expectRefused(call: HostCall, member: string, argument: unknown): void {
  let message = 'it was accepted';
  try {
    checkHostArgument(call, argument);
  } catch (error) {
    message = String(error instanceof Error ? error.message : error);
  }
  expect(message.slice(0, `${call}: ${member}`.length)).toBe(`${call}: ${member}`);
}

describe('checkHostArgument: notify', () => {
  it.each<Refused>([
    ['a title without `en`', 'title', { ...STICKY, title: NO_EN }],
    ['a body without `en`', 'body', { ...STICKY, body: NO_EN }],
    ['an origin without `en`', 'origin', { ...STICKY, origin: NO_EN }],
    ['a label without `en`', 'actions[0].label', { ...ASK, actions: [{ ...ADD, label: NO_EN }] }],
    ['no mode', 'mode', { tone: 'info', title: 'Saved' }],
    ['no tone', 'tone', { mode: 'flash', title: 'Saved' }],
    ['no title', 'title', { mode: 'flash', tone: 'info' }],
    ['an action without id', 'actions[0].id', { ...ASK, actions: [{ label: 'Add' }] }],
    ['an action without label', 'actions[0].label', { ...ASK, actions: [{ id: 'add' }] }],
    ['the second action wrong', 'actions[1].label', { ...ASK, actions: [ADD, { id: 'no' }] }],
    ['an unknown mode', 'mode', { ...FLASH, mode: 'toast' }],
    ['an unknown tone', 'tone', { ...FLASH, tone: 'red' }],
    ['a `to` that is no string', 'to', { ...FLASH, to: 7 }],
    ['progress below 0', 'progress', { ...STICKY, progress: -0.1 }],
    ['progress above 1', 'progress', { ...STICKY, progress: 1.1 }],
    ['another word than `spinner`', 'progress', { ...STICKY, progress: 'half' }],
  ])('[34-02-03 §5] refuses %s', (_what, member, argument) => {
    expectRefused('notify', member, argument);
  });

  it.each<Refused>([
    ['`progress` on a flash', 'progress', { ...FLASH, progress: 0.5 }],
    ['a spinner on a flash', 'progress', { ...FLASH, progress: 'spinner' }],
    ['`actions` on a flash', 'actions', { ...FLASH, actions: [ADD] }],
    ['`actions` on a sticky', 'actions', { ...STICKY, actions: [ADD] }],
  ])('[34-02-03 §5] refuses %s', (_what, member, argument) => {
    expectRefused('notify', member, argument);
  });

  it.each([0, 0.5, 1, 'spinner'])('[34-02-03 §5] accepts the progress %j', (progress) => {
    for (const spec of [STICKY, ASK]) {
      expect(() => {
        checkHostArgument('notify', { ...spec, progress });
      }).not.toThrow();
    }
  });
});

describe('checkHostArgument: confirm', () => {
  it.each<Refused>([
    ['a title without `en`', 'title', { title: NO_EN }],
    ['a body without `en`', 'body', { title: 'Restart?', body: NO_EN }],
    ['a confirmLabel without `en`', 'confirmLabel', { title: 'Restart?', confirmLabel: NO_EN }],
    [
      'the label of a detail without `en`',
      'details[0].label',
      { title: 'Restart?', details: [{ ...DETAIL, label: NO_EN }] },
    ],
    ['no title', 'title', {}],
    [
      'a detail without label',
      'details[0].label',
      { title: 'Restart?', details: [{ value: 'x' }] },
    ],
    [
      'a detail without value',
      'details[1].value',
      { title: 'Restart?', details: [DETAIL, { label: 'Address' }] },
    ],
    ['an unknown tone', 'tone', { title: 'Restart?', tone: 'red' }],
  ])('[34-02-03 §5] refuses %s', (_what, member, argument) => {
    expectRefused('confirm', member, argument);
  });
});

describe('checkHostArgument: menu and page', () => {
  // the whole argument is the text, or the list: there is no member to name
  it.each<readonly [HostCall, string, unknown]>([
    ['menu.setLabel', 'a text without `en`', NO_EN],
    ['menu.setLabel', '`undefined`', undefined],
    ['page.title', 'a text without `en`', NO_EN],
    ['page.title', '`undefined`', undefined],
    ['page.crumbs', 'what is no list', { label: 'Roof' }],
    ['page.actions', 'what is no list', ADD_PAGE],
  ])('[34-02-03 §5] `%s` refuses %s', (call, _what, argument) => {
    expectRefused(call, '', argument);
  });

  it.each<Refused>([
    ['a label without `en`', '[0].label', [{ label: NO_EN }]],
    ['no label', '[1].label', [{ label: 'Roof' }, { to: '' }]],
    ['a `to` that is no string', '[0].to', [{ label: 'Roof', to: 7 }]],
  ])('[34-02-03 §5] `page.crumbs` refuses %s', (_what, member, argument) => {
    expectRefused('page.crumbs', member, argument);
  });

  it.each<Refused>([
    ['a label without `en`', '[0].label', [{ ...ADD_PAGE, label: NO_EN }]],
    ['no id', '[0].id', [{ label: 'Add', run }]],
    ['no label', '[0].label', [{ id: 'add', run }]],
    ['no run', '[1].run', [ADD_PAGE, ADD]],
    ['a run that is no function', '[0].run', [{ ...ADD, run: 'add' }]],
  ])('[34-02-03 §5] `page.actions` refuses %s', (_what, member, argument) => {
    expectRefused('page.actions', member, argument);
  });

  it.each<Refused>([
    ['a text without `en`', 'text', { ...BANNER, text: NO_EN }],
    ['no tone', 'tone', { text: 'No data' }],
    ['no text', 'text', { tone: 'warning' }],
    ['an action without label', 'action.label', { ...BANNER, action: { id: 'add', run } }],
    ['an action without run', 'action.run', { ...BANNER, action: ADD }],
  ])('[34-02-03 §5] `page.banner` refuses %s', (_what, member, argument) => {
    expectRefused('page.banner', member, argument);
  });
});

describe('checkHostArgument: what is right', () => {
  it.each<readonly [HostCall, unknown]>([
    [
      'notify',
      {
        ...ASK,
        body: undefined,
        origin: undefined,
        to: undefined,
        progress: undefined,
        actions: [{ ...ADD, primary: undefined }],
      },
    ],
    // also where a value would be refused
    ['notify', { ...FLASH, progress: undefined, actions: undefined }],
    [
      'confirm',
      {
        title: 'Restart?',
        body: undefined,
        details: undefined,
        tone: undefined,
        confirmLabel: undefined,
      },
    ],
    ['page.crumbs', [{ label: 'Roof', to: undefined }]],
    ['page.actions', [{ ...ADD_PAGE, icon: undefined, primary: undefined }]],
    ['page.banner', { ...BANNER, action: undefined }],
  ])('[34-02-03 §5] `%s` accepts an optional member that is `undefined`: %o', (call, argument) => {
    expect(() => {
      checkHostArgument(call, argument);
    }).not.toThrow();
  });

  it.each([
    ['a plain string', 'Roof'],
    ['a record with `en`', { en: 'Roof' }],
    ['a record with more languages', { en: 'Roof', cs: 'Střecha', 'de-AT': 'Dach' }],
  ])('[07 §7] every text may be %s', (_what, text) => {
    const calls: readonly (readonly [HostCall, unknown])[] = [
      [
        'notify',
        { ...ASK, title: text, body: text, origin: text, actions: [{ ...ADD, label: text }] },
      ],
      [
        'confirm',
        { title: text, body: text, confirmLabel: text, details: [{ ...DETAIL, label: text }] },
      ],
      ['menu.setLabel', text],
      ['page.title', text],
      ['page.crumbs', [{ label: text, to: 'history' }]],
      ['page.actions', [{ ...ADD_PAGE, label: text, icon: 'plus', primary: true }]],
      ['page.banner', { ...BANNER, text, action: { ...ADD_PAGE, label: text } }],
    ];
    for (const [call, argument] of calls) {
      expect(() => {
        checkHostArgument(call, argument);
      }).not.toThrow();
    }
  });
});
