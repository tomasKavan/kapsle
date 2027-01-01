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

/** The Neuron rows of research/21, in the same form. */
const NEURON_BOARDS = [
  ['0103', 'S103', ['00']],
  ['1103', 'S103_E', ['00']],
  ['1203', 'S103_I', ['00']],
  ['0203', 'M103', ['00', '01']],
  ['0303', 'M203', ['00', '08']],
  ['0403', 'M303', ['00', '0A']],
  ['0503', 'M523', ['00', '13']],
  ['0603', 'L203', ['00', '08', '08']],
  ['0703', 'L403', ['00', '07', '07']],
  ['0803', 'L523', ['00', '13', '08']],
  ['0903', 'L533', ['00', '13', '13']],
  ['0a03', 'S103_G', ['00']],
  ['0b03', 'M403', ['00', '07']],
  ['0c03', 'M503', ['00', '0F']],
  ['0e03', 'L303', ['00', '0A', '0A']],
  ['0f03', 'L503', ['00', '0F', '09']],
  ['1003', 'L513', ['00', '0F', '0F']],
] as const;

export type BoardCodes =
  | { readonly ok: true; readonly codes: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/** Step 2 of 14 §4. */
export function resolveBoardCodes({ platformId, model }: ProductFacts): BoardCodes {
  const id = platformId.toLowerCase();
  switch (id.slice(2)) {
    case GATE:
      return { ok: true, codes: [] };
    case NEURON:
      return neuronBoards(id);
    case PATRON:
      return patronBoards(id, model);
    default:
      return { ok: false, reason: 'only Patron, Neuron and Gate controllers are supported' };
  }
}

function neuronBoards(id: string): BoardCodes {
  const codes: readonly string[] | undefined = NEURON_BOARDS.find(([known]) => known === id)?.[2];
  if (codes === undefined) return { ok: false, reason: 'the product id is not a known Neuron' };
  // the definition of board 01 reads the registers 4000 and 4001, which only a Patron has;
  // the handshake would not notice (14 §4)
  if (codes.includes('01')) {
    return { ok: false, reason: 'board 01 is supported only in a Patron' };
  }
  return { ok: true, codes };
}

function patronBoards(id: string, model: string): BoardCodes {
  // an old EEPROM has an id that is in no table; then the model finds the row
  const row =
    PATRON_BOARDS.find(([known]) => known === id) ??
    PATRON_BOARDS.find(([, known]) => known.toLowerCase() === model.toLowerCase());
  return row === undefined
    ? { ok: false, reason: 'neither the product id nor the model is a known Patron' }
    : { ok: true, codes: row[2] };
}
