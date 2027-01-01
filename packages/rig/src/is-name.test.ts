import { describe, expect, it } from 'vitest';

import { isName } from './is-name.js';

describe('isName', () => {
  it.each([
    'MC.02.RO.21',
    'MC.02.RO.214',
    'MC.03.DI.316',
    'IE.03.RO.13',
    'MC.01.RO.08.NC',
    'MC.01.RO.01.NO',
    'MC.01.RO.04.COM',
    'MC.02.MB.11',
    'MC.02.SL.12',
    'MC.02.1W.01',
    'IE.04.1W.07',
    'PS.01.24VDC.01.V+',
    'PS.03.5VDC.01.V-',
  ])('[test-rig/01 §1.1] the wire end %s is a name', (name) => {
    expect(isName(name)).toBe(true);
  });

  it.each(['MC.01', 'IE.02', 'DL.04', 'SW.01', 'IA.01', 'TH.02', 'PS.04'])(
    '[test-rig/01 §1.1] the component %s is a name',
    (name) => {
      expect(isName(name)).toBe(true);
    },
  );

  it.each([
    ['one digit, no section', 'MC.01.RO.1'],
    ['three digits, no section', 'MC.01.RO.101'],
    ['one digit at an extension', 'IE.03.RO.5'],
    ['three digits at an extension', 'IE.03.RO.113'],
    ['a section without a channel', 'MC.02.RO.2'],
    ['a section without a channel, MC.03', 'MC.03.DI.3'],
  ])('[test-rig/01 §1.1] the number has the digits of its component: %s (%s)', (_, name) => {
    expect(isName(name)).toBe(false);
  });

  it.each([
    ['component', 'XX.01.RO.01'],
    ['signal', 'MC.01.XX.01'],
    ['contact', 'MC.01.RO.01.ZZ'],
  ])('[test-rig/01 §1.1] an unknown %s is refused: %s', (_, name) => {
    expect(isName(name)).toBe(false);
  });

  it.each([
    ['a relay contact on an input', 'MC.01.DI.01.NC'],
    ['a power contact on a relay', 'MC.01.RO.01.V+'],
  ])('[test-rig/01 §1.1] a contact fits its signal: %s (%s)', (_, name) => {
    expect(isName(name)).toBe(false);
  });

  it.each([
    '',
    'MC',
    'MC.2',
    'MC.02.RO',
    'mc.02.ro.21',
    'MC-02-RO-21',
    ' MC.02.RO.21',
    'MC.02.RO.21\n',
    'MC.02.RO.21.NC.NC',
  ])('[test-rig/01 §1.1] %j has not the form of a name', (name) => {
    expect(isName(name)).toBe(false);
  });
});
