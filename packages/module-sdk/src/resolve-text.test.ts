import { describe, expect, it } from 'vitest';

import { resolveText } from './index.js';

const text = { en: 'Color', 'en-GB': 'Colour', cs: 'Barva', de: 'Farbe' };

describe('resolveText', () => {
  it('[07 §7] takes the exact tag before its primary subtag', () => {
    expect(resolveText(text, ['en-GB'])).toBe('Colour');
  });

  it('[07 §7] takes the first tag it has', () => {
    expect(resolveText(text, ['fr', 'de', 'cs'])).toBe('Farbe');
  });

  it('[07 §7] tries the primary subtag before the next tag', () => {
    expect(resolveText(text, ['cs-CZ', 'de'])).toBe('Barva');
  });

  it.each([[[]], [['fr']], [['fr-CA', 'nb']]])('[07 §7] falls back to `en` for %j', (langs) => {
    expect(resolveText(text, langs)).toBe('Color');
  });

  it('[07 §7] returns a plain string as is', () => {
    expect(resolveText('Sensor', ['cs'])).toBe('Sensor');
  });
});
