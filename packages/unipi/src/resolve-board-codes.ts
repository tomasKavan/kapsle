import type { ProductFacts } from './product-facts.js';

/** The low byte of `platform_id` (research/21, family codes). */
const GATE = '02';
const NEURON = '03';
const PATRON = '07';

/** The Patron rows of research/21: product id, model, board codes in section order. */
const PATRON_BOARDS = [
  ['0107', 'S107', ['00']],
  ['0707', 'S117', ['00']],
  ['0a07', 'S167', ['00']],
  ['0d07', 'S167_2', ['00']],
  ['0207', 'S207', ['01']],
  ['0b07', 'S227', ['01']],
  ['0307', 'M207', ['00', '08']],
  ['0407', 'M527', ['00', '13']],
  ['0507', 'L207', ['00', '08', '08']],
  ['0607', 'L527', ['00', '13', '08']],
  ['0807', 'M267', ['00', '08']],
  ['0e07', 'M267_2', ['00', '08']],
  ['0907', 'M567', ['00', '13']],
  ['0f07', 'M567_2', ['00', '13']],
  ['1007', 'M537', ['00', '30']],
] as const;

export type BoardCodes =
  | { readonly ok: true; readonly codes: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/** Step 2 of 14 §4. */
export function resolveBoardCodes({ platformId, model }: ProductFacts): BoardCodes {
  const id = platformId.toLowerCase();
  const family = id.slice(2);
  if (family === GATE) return { ok: true, codes: [] };
  if (family === NEURON) throw new Error('NotImplemented: the boards of a Neuron');
  if (family !== PATRON) {
    return { ok: false, reason: 'only Patron and Gate controllers are supported' };
  }
  // an old EEPROM has an id that is in no table; then the model finds the row
  const row =
    PATRON_BOARDS.find(([known]) => known === id) ??
    PATRON_BOARDS.find(([, known]) => known.toLowerCase() === model.toLowerCase());
  return row === undefined
    ? { ok: false, reason: 'neither the product id nor the model is a known Patron' }
    : { ok: true, codes: row[2] };
}
