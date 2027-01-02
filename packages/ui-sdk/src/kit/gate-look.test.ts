import { resolveText } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { gateLook, type Gate } from './gate-look.js';

const KIT = '../../../../docs/dev/design/kapsle/34-Inspector-UI/34-01-Design-system/src/icons.mjs';
const kit: unknown = await import(new URL(KIT, import.meta.url).href);
const drawings: unknown = Reflect.get(Object(kit), 'icons');
const isInKit = (icon: string): boolean => typeof Reflect.get(Object(drawings), icon) === 'string';

const words = (gate: Gate): string => resolveText(gateLook(gate).text, ['en']);

describe('gateLook', () => {
  it.each(['operate', 'manage', 'administer'] as const)(
    '[34-02-02 §9.2] a control that needs a privilege names it: `%s`',
    (privilege) => {
      expect(words({ kind: 'privilege', privilege })).toBe(`needs ${privilege}`);
    },
  );

  it.each([
    ['pin', /^needs (a )?PIN$/],
    ['mutates', /^mutates$/],
    ['read-only', /^read-only$/],
  ] as const)('[34-02-02 §9.2] the gate `%s` has its words', (kind, expected) => {
    expect(words({ kind })).toMatch(expected);
  });

  it('[34-02-02 §9.2] each kind has an icon of its own, from the set of the host', () => {
    const gates: readonly Gate[] = [
      { kind: 'privilege', privilege: 'manage' },
      { kind: 'pin' },
      { kind: 'mutates' },
      { kind: 'read-only' },
    ];
    const icons = gates.map((gate) => gateLook(gate).icon);

    expect(new Set(icons).size).toBe(4);
    expect(icons.filter((icon) => !isInKit(icon))).toEqual([]);
  });
});
