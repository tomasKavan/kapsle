import type { DutName } from '../dut-name.js';
import type { Name } from '../name.js';

/** One call the code under test made to a fake of the rig. */
export type FakeRigCall =
  | { readonly op: 'relay'; readonly name: Name; readonly on: boolean }
  | { readonly op: 'input' | 'analogIn'; readonly name: Name }
  | { readonly op: 'analogOut'; readonly name: Name; readonly volts: number }
  | { readonly op: 'ssh'; readonly dut: DutName; readonly command: string };
