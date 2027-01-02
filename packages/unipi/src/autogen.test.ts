import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import type { CommandResult } from './autogen-system.js';
import { runAutogen } from './run-autogen.js';
import {
  FakeAutogenSystem,
  type FakeAutogenOptions,
  type FakeCall,
} from './testing/fake-autogen-system.js';

const ID_DIR = '/run/unipi-plc/unipi-id';
const UNIPITCP = '/etc/default/unipitcp';
const OWSERVER = '/usr/bin/owserver';
const ONBOARD = '/etc/kapsle/autogen-onboard.yaml';
const ONEWIRE = '/etc/kapsle/autogen-onewire.yaml';

const NOW = new Date('2026-09-24T10:03:00Z');
const GENERATED_AT: unknown = expect.stringMatching(/^2026-09-24T10:03:00(\.000)?Z$/);
const RUN_D = ['--generated-by', 'run.d'];

const OLD_ONBOARD = 'the older onboard file\n';
const OLD_ONEWIRE = 'the older 1-Wire file\n';
const OLD_FILES = { [ONBOARD]: OLD_ONBOARD, [ONEWIRE]: OLD_ONEWIRE };

/** The definition that has the board code (38 §3.1). */
const DEFINITIONS: Readonly<Record<string, string>> = {
  '00': 'modbus/unipi/brain-s107',
  '01': 'modbus/unipi/brain-s207',
  '08': 'modbus/unipi/board-16di14ro',
  '13': 'modbus/unipi/board-4di5ro4ai4ao',
};

/** The Patron rows of research/21, without M537. */
const PATRON: readonly (readonly [id: string, model: string, codes: string])[] = [
  ['0107', 'S107', '00'],
  ['0707', 'S117', '00'],
  ['0a07', 'S167', '00'],
  ['0d07', 'S167_2', '00'],
  ['0207', 'S207', '01'],
  ['0b07', 'S227', '01'],
  ['0307', 'M207', '00 08'],
  ['0407', 'M527', '00 13'],
  ['0507', 'L207', '00 08 08'],
  ['0607', 'L527', '00 13 08'],
  ['0807', 'M267', '00 08'],
  ['0e07', 'M267_2', '00 08'],
  ['0907', 'M567', '00 13'],
  ['0f07', 'M567_2', '00 13'],
];

/** The Neuron rows of research/21 with only the boards `00`, `08` and `13`, without L203. */
const NEURON: readonly (readonly [id: string, model: string, codes: string])[] = [
  ['0103', 'S103', '00'],
  ['1103', 'S103_E', '00'],
  ['1203', 'S103_I', '00'],
  ['0a03', 'S103_G', '00'],
  ['0303', 'M203', '00 08'],
  ['0503', 'M523', '00 13'],
  ['0803', 'L523', '00 13 08'],
  ['0903', 'L533', '00 13 13'],
];

const devicesOf = (codes: string): readonly object[] =>
  codes.split(' ').map((boardCode, index) => ({
    unit: index + 1,
    definition: DEFINITIONS[boardCode],
    boardCode,
  }));

const idFiles = (platformId: string, model: string): Record<string, string> => ({
  [`${ID_DIR}/platform_id`]: platformId,
  [`${ID_DIR}/product_model`]: `${model}\n`,
});

const ok = (stdout: string): CommandResult => ({ ok: true, stdout });

/** `unipiid <name>`: exit 0 also when it finds nothing. */
const unipiid =
  (answers: Readonly<Record<string, string>>) =>
  (args: readonly string[]): CommandResult =>
    ok(answers[args[0] ?? ''] ?? '');

const SYSTEMCTL = {
  systemctl: () => ok(''),
  '/usr/bin/systemctl': () => ok(''),
  '/bin/systemctl': () => ok(''),
};

interface World extends FakeAutogenOptions {
  /** `platform_id` and `product_model`; the default is an M527. */
  readonly product?: readonly [string, string];
  /** `false`: the id files are not there. */
  readonly ids?: boolean;
  /** `false`: the package `owserver` is not installed. */
  readonly owserver?: boolean;
  /** The content of `/etc/default/unipitcp`. */
  readonly unipitcp?: string;
}

function world(options: World = {}): FakeAutogenSystem {
  const { product = ['0407', 'M527'], ids = true, owserver = true, unipitcp } = options;
  return new FakeAutogenSystem({
    now: options.now ?? NOW,
    fails: options.fails ?? (() => false),
    files: {
      ...(ids ? idFiles(...product) : {}),
      ...(owserver ? { [OWSERVER]: '' } : {}),
      ...(unipitcp === undefined ? {} : { [UNIPITCP]: unipitcp }),
      ...options.files,
    },
    commands: { ...SYSTEMCTL, ...options.commands },
  });
}

const content = (system: FakeAutogenSystem, file: string): string | undefined =>
  system.files.get(file)?.content;

function written(system: FakeAutogenSystem, file: string): unknown {
  const text = content(system, file);
  if (text === undefined) throw new Error(`not written: ${file}`);
  const document: unknown = parse(text);
  return document;
}

const restarts = (system: FakeAutogenSystem): readonly FakeCall[] =>
  system.calls.filter((c) => c.op === 'run' && path.basename(c.command) === 'systemctl');

/** A run that succeeds. */
async function generate(
  system: FakeAutogenSystem,
  args: readonly string[] = RUN_D,
): Promise<FakeAutogenSystem> {
  await expect(runAutogen(args, system)).resolves.toBe(0);
  return system;
}

/** A run that is refused: non-zero exit, both older files as they were. */
async function refuse(options: World): Promise<FakeAutogenSystem> {
  const system = world({ ...options, files: { ...options.files, ...OLD_FILES } });
  const code = await runAutogen(RUN_D, system);

  expect(code).not.toBe(0);
  expect(content(system, ONBOARD)).toBe(OLD_ONBOARD);
  expect(content(system, ONEWIRE)).toBe(OLD_ONEWIRE);
  return system;
}

const sha256 = (text: string): string =>
  `sha256:${createHash('sha256').update(text).digest('hex')}`;

const transportOf = async (unipitcp: string | undefined): Promise<unknown> => {
  const system = await generate(world(unipitcp === undefined ? {} : { unipitcp }));
  const onboard = written(system, ONBOARD);
  if (typeof onboard !== 'object' || onboard === null || !('transport' in onboard)) {
    throw new Error('no transport');
  }
  return onboard.transport;
};

describe('autogen: the files', () => {
  it('[14 §10] the facts of an M527 give the two files', async () => {
    const system = await generate(world());

    expect(written(system, ONBOARD)).toEqual({
      schema: 1,
      generatedAt: GENERATED_AT,
      generatedBy: 'run.d',
      fingerprint: sha256('0407 M527'),
      transport: { kind: 'modbus-tcp', host: '127.0.0.1', port: 502 },
      devices: devicesOf('00 13'),
    });
    expect(written(system, ONEWIRE)).toEqual({
      schema: 1,
      generatedAt: GENERATED_AT,
      generatedBy: 'run.d',
      transport: { kind: 'owserver', host: '127.0.0.1', port: 4304 },
    });
  });

  it('[14 §4] the fingerprint is SHA-256 of "<platform_id> <product_model>", without the line end', async () => {
    const system = world({
      files: {
        [`${ID_DIR}/platform_id`]: '0507\n',
        [`${ID_DIR}/product_model`]: 'L207\n',
      },
    });
    await generate(system);

    expect(written(system, ONBOARD)).toMatchObject({ fingerprint: sha256('0507 L207') });
  });

  it.each([
    ['run.d', RUN_D],
    ['manual', []],
  ])('[14 §10] generatedBy is `%s` with the arguments %j', async (generatedBy, args) => {
    const system = await generate(world(), args);

    expect(written(system, ONBOARD)).toMatchObject({ generatedBy });
    expect(written(system, ONEWIRE)).toMatchObject({ generatedBy });
  });
});

describe('autogen: the product facts', () => {
  const answers = { platform_id: '0407\n', product_model: 'M527\n' };

  it.each(['unipiid', '/opt/unipi/tools/unipiid'])(
    '[14 §10] without the id files the answers of `%s` give the same files',
    async (command) => {
      const fromFiles = await generate(world());
      const system = await generate(
        world({ ids: false, commands: { [command]: unipiid(answers) } }),
      );

      expect(content(system, ONBOARD)).toBe(content(fromFiles, ONBOARD));
      expect(content(system, ONEWIRE)).toBe(content(fromFiles, ONEWIRE));
    },
  );

  it.each(['platform_id', 'product_model'])(
    '[14 §4] only the missing file `%s` is asked from `unipiid`',
    async (missing) => {
      const files = Object.fromEntries(
        Object.entries(idFiles('0407', 'M527')).filter(([file]) => file !== `${ID_DIR}/${missing}`),
      );
      const system = world({ ids: false, files, commands: { unipiid: unipiid(answers) } });
      await generate(system);

      expect(written(system, ONBOARD)).toMatchObject({
        fingerprint: sha256('0407 M527'),
        devices: devicesOf('00 13'),
      });
      expect(system.calls.filter((c) => c.op === 'run' && c.command === 'unipiid')).toEqual([
        { op: 'run', command: 'unipiid', args: [missing] },
      ]);
    },
  );

  describe.each(['platform_id', 'product_model'] as const)('the fact `%s`', (fact) => {
    it.each(['', '\n'])('[14 §10] an empty `unipiid` answer %j is refused', async (empty) => {
      const system = await refuse({
        ids: false,
        commands: { unipiid: unipiid({ ...answers, [fact]: empty }) },
      });

      expect(system.reports.join('\n')).toContain(fact);
    });
  });

  it('[14 §4] without the id files and without `unipiid` the run is refused', async () => {
    const system = await refuse({ ids: false });

    expect(system.reports.join('\n')).toMatch(/platform_id|product_model|unipiid/);
  });

  it.each(['407', '00407', 'zz07', '0x07', '04 07'])(
    '[14 §4] the `platform_id` %j, not four hex digits, is refused',
    async (platformId) => {
      const system = await refuse({ product: [platformId, 'M527'] });

      expect(system.reports.join('\n')).toContain('platform_id');
    },
  );
});

describe('autogen: the boards', () => {
  it.each(PATRON)(
    '[14 §4] the Patron %s %s gives the boards %s, units from 1',
    async (platformId, model, codes) => {
      const system = await generate(world({ product: [platformId, model] }));

      expect(written(system, ONBOARD)).toMatchObject({ devices: devicesOf(codes) });
    },
  );

  it('[14 §10] a Neuron L203 gives the units 1–3 with the boards 00, 08 and 08', async () => {
    const system = await generate(world({ product: ['0603', 'L203'] }));

    expect(written(system, ONBOARD)).toMatchObject({
      fingerprint: sha256('0603 L203'),
      devices: devicesOf('00 08 08'),
    });
  });

  it.each(NEURON)(
    '[14 §4] the Neuron %s %s gives the boards %s, units from 1',
    async (platformId, model, codes) => {
      const system = await generate(world({ product: [platformId, model] }));

      expect(written(system, ONBOARD)).toMatchObject({ devices: devicesOf(codes) });
    },
  );

  it('[14 §10] `ff07` with `S167` gives the boards of an S167', async () => {
    const system = await generate(world({ product: ['ff07', 'S167'] }));

    expect(written(system, ONBOARD)).toMatchObject({
      fingerprint: sha256('ff07 S167'),
      devices: devicesOf('00'),
    });
  });

  it.each([
    ['s167', '00'],
    ['l527', '00 13 08'],
  ])('[14 §4] the model `%s` of an unknown id is matched ignoring case', async (model, codes) => {
    const system = await generate(world({ product: ['ff07', model] }));

    expect(written(system, ONBOARD)).toMatchObject({ devices: devicesOf(codes) });
  });

  it.each([
    ['0002', 'G100'],
    ['1102', 'G110'],
    ['ff02', 'M527'],
  ])('[14 §10] a Gate %s %s gives `devices: []`', async (platformId, model) => {
    const system = await generate(world({ product: [platformId, model] }));

    expect(written(system, ONBOARD)).toMatchObject({
      transport: { kind: 'modbus-tcp', host: '127.0.0.1', port: 502 },
      devices: [],
    });
  });

  it.each([
    ['[14 §10] `ff07` with an unknown model', 'ff07', 'X999'],
    // Board 01 has a definition, but only for a Patron.
    ['[14 §10] a Neuron M103', '0203', 'M103'],
    ['[14 §10] a Neuron L303', '0e03', 'L303'],
    ['[14 §4] a Neuron M303', '0403', 'M303'],
    ['[14 §4] a Neuron L403', '0703', 'L403'],
    ['[14 §4] a Neuron M403', '0b03', 'M403'],
    ['[14 §4] a Neuron M503', '0c03', 'M503'],
    ['[14 §4] a Neuron L503', '0f03', 'L503'],
    ['[14 §4] a Neuron L513', '1003', 'L513'],
    // The model finds only a Patron, and only among the Patrons.
    ['[14 §4] a Neuron with an unknown id and the model L203', 'ff03', 'L203'],
    ['[14 §4] a Neuron with an unknown id and the model S167', 'ff03', 'S167'],
    ['[14 §4] a Patron with an unknown id and the model L203', 'ff07', 'L203'],
    ['[14 §10] a Unipi 1.1', '0101', 'UNIPI11'],
    ['[14 §10] an M537', '1007', 'M537'],
    ['[14 §4] an Edge E410', '0306', 'E410'],
    // A Patron model name does not make another family a Patron.
    ['[14 §4] an Iris', '000f', 'S167'],
  ])('%s is refused, with a message that names the product', async (_name, platformId, model) => {
    const system = await refuse({ product: [platformId, model] });

    expect(system.reports.join('\n')).toMatch(new RegExp(`${platformId}|${model}`, 'i'));
  });

  it('[14 §4] the message of an M537 names the board code without a definition', async () => {
    const system = await refuse({ product: ['1007', 'M537'] });

    expect(system.reports.join('\n')).toMatch(/M537|1007/);
    expect(system.reports.join('\n')).toMatch(/(?<![0-9a-z])30(?![0-9a-z])/i);
  });
});

describe('autogen: the transport endpoint', () => {
  it.each([
    ['LISTEN_IP=192.168.1.5\nLISTEN_PORT=1502\n', '192.168.1.5', 1502],
    ['LISTEN_IP=192.168.1.5\n', '192.168.1.5', 502],
    ['LISTEN_PORT=1502\n', '127.0.0.1', 1502],
  ])('[14 §10] %j is used', async (unipitcp, host, port) => {
    await expect(transportOf(unipitcp)).resolves.toEqual({ kind: 'modbus-tcp', host, port });
  });

  it.each([
    ['no file', undefined],
    ['neither key set', '# LISTEN_IP=192.168.1.5\n#LISTEN_PORT=1502\n'],
  ])('[14 §4] %s: 127.0.0.1 and 502', async (_name, unipitcp) => {
    await expect(transportOf(unipitcp)).resolves.toEqual({
      kind: 'modbus-tcp',
      host: '127.0.0.1',
      port: 502,
    });
  });

  it('[14 §10] `LISTEN_IP` 0.0.0.0 gives 127.0.0.1', async () => {
    await expect(transportOf('LISTEN_IP=0.0.0.0\nLISTEN_PORT=1502\n')).resolves.toEqual({
      kind: 'modbus-tcp',
      host: '127.0.0.1',
      port: 1502,
    });
  });
});

describe('autogen: the 1-Wire file', () => {
  it('[16 §3] has its own endpoint, also when `unipitcp` is elsewhere', async () => {
    const system = await generate(world({ unipitcp: 'LISTEN_IP=192.168.1.5\nLISTEN_PORT=1502\n' }));

    expect(written(system, ONEWIRE)).toMatchObject({
      transport: { kind: 'owserver', host: '127.0.0.1', port: 4304 },
    });
  });

  it('[16 §3] is written on a Gate too', async () => {
    const system = await generate(world({ product: ['0002', 'G100'] }), []);

    expect(written(system, ONEWIRE)).toEqual({
      schema: 1,
      generatedAt: GENERATED_AT,
      generatedBy: 'manual',
      transport: { kind: 'owserver', host: '127.0.0.1', port: 4304 },
    });
  });

  it('[14 §10] without `owserver` only the onboard file is written', async () => {
    const system = await generate(world({ owserver: false }));

    expect(written(system, ONBOARD)).toMatchObject({ devices: devicesOf('00 13') });
    expect(system.files.has(ONEWIRE)).toBe(false);
  });

  it('[14 §10] without `owserver` an older 1-Wire file stays as it was', async () => {
    const system = await generate(world({ owserver: false, files: OLD_FILES }));

    expect(content(system, ONBOARD)).not.toBe(OLD_ONBOARD);
    expect(content(system, ONEWIRE)).toBe(OLD_ONEWIRE);
  });
});

describe('autogen: how the files are written', () => {
  const renameTo = (system: FakeAutogenSystem, file: string): number =>
    system.calls.findIndex((c) => c.op === 'rename' && c.to === file);

  /** The temp file that becomes `file`. */
  function tempOf(system: FakeAutogenSystem, file: string): string {
    const call = system.calls[renameTo(system, file)];
    if (call?.op !== 'rename') throw new Error(`no rename to ${file}`);
    return call.from;
  }

  it.each([ONBOARD, ONEWIRE])('[14 §4] %s is written atomically', async (file) => {
    const system = await generate(world({ files: OLD_FILES }));
    const temp = tempOf(system, file);

    expect(temp).not.toBe(file);
    expect(path.dirname(temp)).toBe(path.dirname(file));
    expect(system.calls.filter((c) => c.op === 'writeFile' && c.path === file)).toEqual([]);
    expect(system.calls.filter((c) => c.op === 'remove' && c.path === file)).toEqual([]);
    expect(system.files.has(temp)).toBe(false);
  });

  it.each([ONBOARD, ONEWIRE])(
    '[14 §4] %s is root:kapsle 0640 before it is visible',
    async (file) => {
      const system = await generate(world());
      const temp = tempOf(system, file);
      const before = system.calls.slice(0, renameTo(system, file));

      expect(before).toContainEqual({ op: 'setOwner', path: temp, owner: 'root', group: 'kapsle' });
      expect(before).toContainEqual({ op: 'setMode', path: temp, mode: 0o640 });
      expect(system.files.get(file)).toMatchObject({ owner: 'root', group: 'kapsle', mode: 0o640 });
    },
  );

  it.each(['writeFile', 'setOwner', 'setMode', 'rename'] as const)(
    '[14 §4] when `%s` fails the older files stay and nothing restarts',
    async (op) => {
      const system = world({ files: OLD_FILES, fails: (call) => call.op === op });
      const code = await runAutogen(RUN_D, system).catch(() => 1);

      expect(system.calls.map((c) => c.op)).toContain(op);
      expect(code).not.toBe(0);
      expect(content(system, ONBOARD)).toBe(OLD_ONBOARD);
      expect(content(system, ONEWIRE)).toBe(OLD_ONEWIRE);
      expect(restarts(system)).toEqual([]);
    },
  );

  it.each([
    ['reading `/etc/default/unipitcp`', 'readFile', UNIPITCP],
    ['looking for `owserver`', 'exists', OWSERVER],
  ] as const)('[14 §4] when %s fails neither file is written', async (_name, method, target) => {
    const system = world({ files: OLD_FILES, unipitcp: 'LISTEN_PORT=1502\n' });
    const real = system[method].bind(system);
    let reached = false;
    Object.assign(system, {
      [method]: (file: string) => {
        if (file !== target) return real(file);
        reached = true;
        return Promise.reject(new Error(`fake failure: ${method}`));
      },
    });
    const code = await runAutogen(RUN_D, system).catch(() => 1);

    expect(reached).toBe(true);
    expect(code).not.toBe(0);
    expect(system.calls.filter((c) => c.op === 'writeFile' || c.op === 'rename')).toEqual([]);
    expect(content(system, ONBOARD)).toBe(OLD_ONBOARD);
    expect(content(system, ONEWIRE)).toBe(OLD_ONEWIRE);
  });
});

// basics/01 §3.3.2; `design-refs` knows only design/kapsle, so the titles cite 14 §4.
describe('autogen: the daemon', () => {
  it.each([
    ['both files', true],
    ['the onboard file only', false],
  ])('[14 §4] after new files (%s) it is restarted once, at the end', async (_name, owserver) => {
    const system = await generate(world({ owserver }));
    const calls = restarts(system);

    expect(calls).toEqual([expect.objectContaining({ args: ['try-restart', 'kapsle'] })]);
    const restart = system.calls.findIndex((c) => c === calls[0]);
    const lastRename = system.calls.map((c) => c.op).lastIndexOf('rename');
    expect(lastRename).toBeGreaterThanOrEqual(0);
    expect(restart).toBeGreaterThan(lastRename);
  });

  it('[14 §4] a refused run does not restart it', async () => {
    const system = await refuse({ product: ['0203', 'M103'] });

    expect(restarts(system)).toEqual([]);
  });
});

describe('autogen: the run.d script', () => {
  const read = (file: string): string =>
    readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

  it('[14 §4] runs the program with Node and passes `--generated-by run.d`', () => {
    const commands = read('run.d/61-kapsle-autogen.sh')
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('#'))
      .join('\n');

    expect(commands).toContain(
      '/usr/lib/kapsle/plugins/node_modules/@kapsle/unipi/dist/autogen.js',
    );
    expect(commands).toMatch(/\bnode\b.*--generated-by run\.d/);
  });

  it('[14 §4] is part of the package', () => {
    const manifest: unknown = JSON.parse(read('package.json'));

    expect(manifest).toHaveProperty(
      'files',
      expect.arrayContaining([expect.stringMatching(/^run\.d(\/|$)/)]),
    );
  });
});
