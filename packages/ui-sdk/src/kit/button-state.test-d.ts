import { describe, expectTypeOf, it } from 'vitest';

import type { ActionButtonProps } from './action-button.js';

interface Words {
  readonly kind: 'text';
  readonly text: string;
}

describe('a disabled button: types', () => {
  it('[34-02-02 §9.1] a button cannot be disabled without a reason', () => {
    expectTypeOf<{ label: string }>().toExtend<ActionButtonProps>();
    expectTypeOf<{ label: string; disabled: Words }>().toExtend<ActionButtonProps>();

    expectTypeOf<{ label: string; disabled: true }>().not.toExtend<ActionButtonProps>();
    expectTypeOf<{
      label: string;
      disabled: Omit<Words, 'text'>;
    }>().not.toExtend<ActionButtonProps>();
  });
});
