import { describe, expect, it } from 'vitest';

import type { NotificationSpec } from './notification-spec.js';
import { updateNotification } from './update-notification.js';

const TEXT = { tone: 'info', title: 'Scan' } as const;
const ACTIONS = [{ id: 'add', label: 'Add' }];
const FLASH: NotificationSpec = { ...TEXT, mode: 'flash' };
const STICKY: NotificationSpec = { ...TEXT, mode: 'sticky' };
const SCAN: NotificationSpec = { ...STICKY, progress: 0.5 };
const ASK: NotificationSpec = { ...TEXT, mode: 'confirm', progress: 'spinner', actions: ACTIONS };

describe('updateNotification: a new mode', () => {
  it.each<readonly [string, NotificationSpec, unknown, NotificationSpec]>([
    ['a sticky to flash drops `progress`', SCAN, { mode: 'flash' }, FLASH],
    ['a confirm to flash drops `progress` and `actions`', ASK, { mode: 'flash' }, FLASH],
    [
      'a confirm to sticky drops `actions` and keeps `progress`',
      ASK,
      { mode: 'sticky' },
      { ...STICKY, progress: 'spinner' },
    ],
    [
      'a confirm to sticky takes a new `progress`',
      ASK,
      { mode: 'sticky', progress: 1 },
      { ...STICKY, progress: 1 },
    ],
    [
      'a sticky to confirm takes `actions` and keeps `progress`',
      SCAN,
      { mode: 'confirm', actions: ACTIONS },
      { ...SCAN, mode: 'confirm', actions: ACTIONS },
    ],
    [
      'an `undefined` beside the new mode is absent',
      SCAN,
      { mode: 'flash', progress: undefined },
      FLASH,
    ],
  ])('[34-02-03 §5] %s', (_name, shown, patch, expected) => {
    const before = structuredClone(shown);

    expect(updateNotification(shown, patch)).toEqual(expected);

    expect(shown).toEqual(before);
  });
});

describe('updateNotification: the same mode', () => {
  it.each<readonly [string, unknown, NotificationSpec]>([
    ['the title', { title: { en: 'Scan done' } }, { ...ASK, title: { en: 'Scan done' } }],
    ['the tone', { tone: 'success' }, { ...ASK, tone: 'success' }],
    ['the progress', { progress: 1 }, { ...ASK, progress: 1 }],
    ['nothing', {}, ASK],
  ])('[34-02-03 §5] it may bring only %s', (_name, patch, expected) => {
    expect(updateNotification(ASK, patch)).toEqual(expected);
  });

  it('[34-02-03 §5] a member that is `undefined` leaves what was shown', () => {
    const patch = {
      mode: undefined,
      tone: undefined,
      title: undefined,
      actions: undefined,
      progress: undefined,
    };

    const { mode, tone, title, actions, progress } = updateNotification(ASK, patch);

    expect({ mode, tone, title, actions, progress }).toEqual(ASK);
  });
});

describe('updateNotification: what is refused', () => {
  it.each<readonly [string, NotificationSpec, string, unknown]>([
    ['`flash` and `progress` together', SCAN, 'progress', { mode: 'flash', progress: 1 }],
    ['`flash` and `actions` together', ASK, 'actions', { mode: 'flash', actions: ACTIONS }],
    ['`sticky` and `actions` together', ASK, 'actions', { mode: 'sticky', actions: ACTIONS }],
    ['only `progress` on a shown flash', FLASH, 'progress', { progress: 1 }],
    ['only `actions` on a shown sticky', SCAN, 'actions', { actions: ACTIONS }],
    ['a title without `en`', SCAN, 'title', { title: { cs: 'Hledání' } }],
    ['an action without label', ASK, 'actions[0].label', { actions: [{ id: 'add' }] }],
    ['an unknown mode', SCAN, 'mode', { mode: 'toast' }],
    ['a progress above 1', SCAN, 'progress', { progress: 50 }],
  ])('[34-02-03 §5] %s', (_name, shown, member, patch) => {
    const before = structuredClone(shown);
    let message = 'it was accepted';
    try {
      updateNotification(shown, patch);
    } catch (error) {
      message = String(error instanceof Error ? error.message : error);
    }

    expect(message.slice(0, `update: ${member}`.length)).toBe(`update: ${member}`);
    expect(shown).toEqual(before);
  });
});
