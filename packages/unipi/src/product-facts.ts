import type { AutogenSystem } from './autogen-system.js';

const ID_DIR = '/run/unipi-plc/unipi-id';
/** On `PATH`, else in the directory of the Unipi tools (14 §4). */
const UNIPIID = ['unipiid', '/opt/unipi/tools/unipiid'];

export interface ProductFacts {
  readonly platformId: string;
  readonly model: string;
}

export type ReadProductFacts =
  | { readonly ok: true; readonly facts: ProductFacts }
  | { readonly ok: false; readonly reason: string };

/** Step 1 of 14 §4. */
export async function readProductFacts(system: AutogenSystem): Promise<ReadProductFacts> {
  const platformId = await readFact(system, 'platform_id');
  const model = await readFact(system, 'product_model');
  if (platformId === '') return missing('platform_id');
  if (model === '') return missing('product_model');
  if (!/^[0-9a-f]{4}$/i.test(platformId)) {
    return { ok: false, reason: `${model}: platform_id "${platformId}" is not four hex digits` };
  }
  return { ok: true, facts: { platformId, model } };
}

const missing = (name: string): ReadProductFacts => ({
  ok: false,
  reason: `the product is unknown: no ${name} in ${ID_DIR}/ or from unipiid`,
});

/** Empty: the fact is missing, as `unipiid` exits 0 also when it finds nothing. */
async function readFact(system: AutogenSystem, name: string): Promise<string> {
  const file = await system.readFile(`${ID_DIR}/${name}`);
  if (file !== undefined) return file.trim();
  for (const command of UNIPIID) {
    const result = await system.run(command, [name]);
    if (result.ok) return result.stdout.trim();
    if (result.kind === 'failed') break;
  }
  return '';
}
