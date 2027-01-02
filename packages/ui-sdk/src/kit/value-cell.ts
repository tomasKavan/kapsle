import { defineComponent, type DefineSetupFnComponent } from 'vue';

import { notImplemented } from '../not-implemented.js';
import type { ReadValue } from './shown-value.js';

/** The props of {@link ValueCell}. */
export type ValueCellProps = ReadValue;

/**
 * A live value with its unit (34-02-02 §9.4): struck through when stale, "—" when unknown. It
 * flashes once when the value changes.
 */
export const ValueCell: DefineSetupFnComponent<ValueCellProps> = defineComponent(
  (props: ValueCellProps) => notImplemented('ValueCell', props),
  // no type for `value`: Vue would turn '' and a missing value into a boolean
  { name: 'ValueCell', props: { value: {}, unit: {}, stale: { type: Boolean } } },
);
