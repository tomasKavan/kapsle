import { createHash } from 'node:crypto';

import { stringify } from 'yaml';

import type { AutogenSystem } from './autogen-system.js';
import { readProductFacts } from './product-facts.js';
import { readBoardDefinitions } from './read-board-definitions.js';
import { readUnipitcpEndpoint } from './read-unipitcp-endpoint.js';
import { resolveBoardCodes } from './resolve-board-codes.js';
import { writeAutogenFiles, type AutogenFile } from './write-autogen-files.js';

const CONFIG_DIR = '/etc/kapsle';
/** The program of the Debian package `owserver` (16 §3). */
const OWSERVER = '/usr/bin/owserver';

type GeneratedBy = 'run.d' | 'manual';

type Generated =
  | { readonly ok: true; readonly files: readonly AutogenFile[] }
  | { readonly ok: false; readonly reason: string };

/**
 * One run of `autogen` (14 §4). `args` are those after the program's path. Returns the exit code:
 * not zero when refused, and then nothing was written, or when the restart fails.
 */
export async function runAutogen(args: readonly string[], system: AutogenSystem): Promise<number> {
  const generatedBy = parseArgs(args);
  if (generatedBy === undefined) {
    system.report('autogen: usage: autogen [--generated-by run.d]');
    return 1;
  }
  const generated = await generate(system, generatedBy);
  if (!generated.ok) {
    system.report(`autogen: refused, nothing written: ${generated.reason}`);
    return 1;
  }
  await writeAutogenFiles(system, generated.files);

  const restart = await system.run('systemctl', ['try-restart', 'kapsle']);
  if (!restart.ok) {
    system.report(`autogen: the files are written, kapsle is not restarted: ${restart.message}`);
    return 1;
  }
  return 0;
}

function parseArgs(args: readonly string[]): GeneratedBy | undefined {
  if (args.length === 0) return 'manual';
  const [name, value, ...rest] = args;
  return name === '--generated-by' && value === 'run.d' && rest.length === 0 ? value : undefined;
}

/** Steps 1 to 5 of 14 §4: the content of the files, or why there is none. */
async function generate(system: AutogenSystem, generatedBy: GeneratedBy): Promise<Generated> {
  const product = await readProductFacts(system);
  if (!product.ok) return product;
  const { platformId, model } = product.facts;
  const refused = (reason: string): Generated => ({
    ok: false,
    reason: `${model} (platform_id ${platformId}): ${reason}`,
  });

  const boards = resolveBoardCodes(product.facts);
  if (!boards.ok) return refused(boards.reason);

  const definitions = await readBoardDefinitions();
  const devices = [];
  for (const [index, boardCode] of boards.codes.entries()) {
    const definition = definitions.get(boardCode);
    if (definition === undefined) return refused(`no definition has board code ${boardCode}`);
    devices.push({ unit: index + 1, definition, boardCode });
  }

  const endpoint = await readUnipitcpEndpoint(system);
  if (!endpoint.ok) return refused(endpoint.reason);
  const owserver = await system.exists(OWSERVER);

  const head = {
    schema: 1,
    generatedAt: system
      .now()
      .toISOString()
      .replace(/\.\d+Z$/, 'Z'),
    generatedBy,
  };
  const fingerprint = createHash('sha256').update(`${platformId} ${model}`).digest('hex');
  const files = [
    autogenFile('autogen-onboard.yaml', {
      ...head,
      fingerprint: `sha256:${fingerprint}`,
      transport: { kind: 'modbus-tcp', host: endpoint.host, port: endpoint.port },
      devices,
    }),
  ];
  if (owserver) {
    files.push(
      autogenFile('autogen-onewire.yaml', {
        ...head,
        transport: { kind: 'owserver', host: '127.0.0.1', port: 4304 },
      }),
    );
  }
  return { ok: true, files };
}

const autogenFile = (name: string, document: object): AutogenFile => ({
  path: `${CONFIG_DIR}/${name}`,
  content: `# Written by autogen of kapsle-unipi. Do not edit.\n${stringify(document)}`,
});
