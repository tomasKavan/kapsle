import * as client from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import * as sdk from './index.js';

describe('@kapsle/ui-sdk', () => {
  it('[34-02-03 §6.5] `checkValue` is the function of `@kapsle/client`', () => {
    expect(sdk.checkValue).toBe(client.checkValue);
  });

  it.each(['Values', 'ValueType', 'Codec'])(
    '[34-02-03 §6.5] the browser entry has no `%s`',
    (name) => {
      expect(Object.keys(sdk)).not.toContain(name);
    },
  );
});
