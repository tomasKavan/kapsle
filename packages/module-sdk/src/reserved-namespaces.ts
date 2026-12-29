/** The table of 04 §4. A new built-in or `@kapsle/*` package adds its namespace here. */
export const reservedNamespaces: ReadonlySet<string> = new Set([
  'modbus-kit',
  'unipi',
  'dali',
  'onewire',
  'system',
  'auth',
  'home',
  'sensor',
  'almanac',
  'ism8i',
  'mimb19n',
  'heating',
  'rainwater',
  'airgenio',
  // one per vendor of a shipped hardware definition
  'dallas',
  'dyp',
  'maxim',
]);
