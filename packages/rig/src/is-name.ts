const COMPONENT = String.raw`(?:MC|IE|DL|SW|IA|TH|PS)\.\d\d`;
const RELAY = String.raw`RO\.\d\d(?:\.(?:NO|NC|COM))?`;
const PLAIN = String.raw`(?:DO|DI|AI|AO|DB|MB|SL|1W)\.\d\d`;
const POWER = String.raw`(?:5|24)VDC\.\d\d(?:\.V[+-])?`;

/** Section, then channel: 2.1 is `21`, 2.14 is `214`. */
const SECTIONED = String.raw`[1-9][1-9]\d?`;
const SECTIONED_END = String.raw`RO\.${SECTIONED}(?:\.(?:NO|NC|COM))?|(?:DO|DI|AI|AO|DB|MB|SL)\.${SECTIONED}|1W\.\d\d`;

const NAME = new RegExp(
  String.raw`^(?:${COMPONENT}|MC\.0[23]\.(?:${SECTIONED_END})|(?!MC\.0[23])${COMPONENT}\.(?:${RELAY}|${PLAIN}|${POWER}))$`,
);

/** True when `text` has the form of test-rig/01 §1.1. It does not say that the rig has such a part. */
export function isName(text: string): boolean {
  return NAME.test(text);
}
