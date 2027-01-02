import { describe, expect, it } from 'vitest';

import { buttonState, type DisabledReason } from './button-state.js';

const REASONS: readonly (readonly [string, DisabledReason])[] = [
  ['a gate', { kind: 'privilege', privilege: 'manage' }],
  ['words', { kind: 'text', text: 'Nothing has changed' }],
];

describe('buttonState', () => {
  it.each(REASONS)('[34-02-02 §10] a disabled button carries its reason: %s', (_name, reason) => {
    expect(buttonState({ label: 'Apply', disabled: reason })).toEqual({
      kind: 'disabled',
      label: 'Apply',
      reason,
    });
  });

  it('[34-02-02 §9.1] an enabled button has no reason', () => {
    const enabled = { kind: 'enabled', label: 'Apply' };

    expect(buttonState({ label: 'Apply' })).toEqual(enabled);
    expect(buttonState({ label: 'Apply', disabled: undefined, busy: undefined })).toEqual(enabled);
  });

  it('[34-02-02 §9.1] a button that waits shows its verb in -ing', () => {
    expect(buttonState({ label: 'Apply', busy: 'Applying…' })).toEqual({
      kind: 'busy',
      label: 'Applying…',
    });
  });

  it.each(REASONS)(
    '[34-02-02 §9.1] a button that waits is busy, also when it has a reason: %s',
    (_name, disabled) => {
      expect(buttonState({ label: 'Apply', busy: 'Applying…', disabled })).toEqual({
        kind: 'busy',
        label: 'Applying…',
      });
    },
  );
});
