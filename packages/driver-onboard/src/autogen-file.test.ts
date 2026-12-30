import { join } from 'node:path';

import { describe, expect, it, onTestFinished } from 'vitest';

import { addUnit, boot, definition, idOf, type Rig } from './testing/onboard-fixtures.js';

const TRANSPORT = { kind: 'modbus-tcp', host: '127.0.0.9', port: 1503 };

/** The file of 14 §3, as an object; JSON is YAML. */
const file = (changes: Readonly<Record<string, unknown>> = {}) => ({
  schema: 1,
  generatedAt: '2026-09-24T10:03:00Z',
  generatedBy: 'run.d',
  fingerprint: 'sha256:3a1c',
  transport: TRANSPORT,
  devices: [{ unit: 3, definition: idOf('box'), boardCode: '00' }],
  ...changes,
});

async function start(): Promise<Rig> {
  const rig = await boot();
  onTestFinished(() => rig.dispose());
  await rig.writeDefinition(definition('box'));
  addUnit(rig.tx, 3);
  return rig;
}

/** `configure()` is rejected, naming the file and its writer, and nothing was opened. */
async function expectRefused(rig: Rig): Promise<void> {
  const path = join(rig.configDir, 'autogen-onboard.yaml');
  const error: unknown = await rig.configure({ source: 'autogen' }).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(Error);
  const message = error instanceof Error ? error.message : '';
  expect(message).toContain(path);
  const rest = message.replaceAll(path, '');
  expect(rest).toContain('autogen');
  expect(rest).toContain('kapsle-unipi');
  expect(rig.opened()).toBe(0);
}

describe('autogen-onboard.yaml', () => {
  it("[14 §10] the file's `transport` and `devices` are used", async () => {
    const rig = await start();
    await rig.writeAutogen(JSON.stringify(file()));

    await rig.run({ source: 'autogen' });
    await rig.advance(1000);

    expect(rig.transports).toMatchObject([TRANSPORT]);
    expect(rig.opened()).toBe(1);
    expect(await rig.get('3.acme.flag.01')).toBe(true);
  });

  it('[14 §10] a missing file rejects `configure()` before `open()`, naming the path', async () => {
    await expectRefused(await start());
  });

  it('[14 §10] a file without `transport` rejects `configure()`, naming the path', async () => {
    const rig = await start();
    await rig.writeAutogen(JSON.stringify(file({ transport: undefined })));

    await expectRefused(rig);
  });

  it.each([
    ['not YAML', 'transport: [unclosed\n'],
    ['empty', ''],
    ['a text', 'hello\n'],
    ['`devices` missing', JSON.stringify(file({ devices: undefined }))],
    ['`devices` not a list', JSON.stringify(file({ devices: 'box' }))],
    ['a device without `definition`', JSON.stringify(file({ devices: [{ unit: 3 }] }))],
    [
      'a unit that is no number',
      JSON.stringify(file({ devices: [{ unit: 'x', definition: idOf('box') }] })),
    ],
  ])('[14 §3] a file that is %s rejects `configure()`, naming `autogen`', async (_, text) => {
    const rig = await start();
    await rig.writeAutogen(text);

    await expectRefused(rig);
  });

  it('[14 §3] a `fingerprint` that fits no box is not checked', async () => {
    const rig = await start();
    await rig.writeAutogen(JSON.stringify(file({ fingerprint: 'sha256:0000' })));

    await rig.run({ source: 'autogen' });
    await rig.advance(1000);

    expect(await rig.get('3.acme.flag.01')).toBe(true);
  });
});
