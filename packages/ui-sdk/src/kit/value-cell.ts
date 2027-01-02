import { defineComponent, h, useTemplateRef, watch, type DefineSetupFnComponent } from 'vue';

import { isFlash, shownValue, type ReadValue } from './shown-value.js';

/** The props of {@link ValueCell}. */
export type ValueCellProps = ReadValue;

// As the kit draws it, `flash` in components.css.
const FLASH: Keyframe[] = [
  { backgroundColor: 'color-mix(in oklab, var(--ui-primary) 25%, transparent)' },
  { backgroundColor: 'transparent' },
];
const FLASH_TIMING: KeyframeAnimationOptions = { duration: 1200, easing: 'ease-out' };

/**
 * A live value with its unit (34-02-02 §9.4): struck through when stale, "—" when unknown. It
 * flashes once when the value changes.
 */
export const ValueCell: DefineSetupFnComponent<ValueCellProps> = defineComponent(
  (props: ValueCellProps) => {
    const cell = useTemplateRef<HTMLElement>('cell');
    let flash: Animation | undefined;
    watch(
      () => props.value,
      (now, before) => {
        if (!isFlash(before, now)) return;
        flash?.cancel();
        flash = cell.value?.animate(FLASH, FLASH_TIMING);
      },
      { flush: 'post' },
    );

    return () => {
      const shown = shownValue(props);
      const isKnown = shown.kind === 'known';
      return h(
        'span',
        {
          ref: 'cell',
          class: [
            'rounded-sm font-mono text-mono tabular-nums',
            !isKnown && 'text-muted',
            isKnown && shown.stale && 'text-muted line-through',
          ],
        },
        [
          h('span', shown.text),
          isKnown && shown.unit !== undefined
            ? h('span', { class: 'ms-0.5 text-muted' }, shown.unit)
            : undefined,
        ],
      );
    };
  },
  // no type for `value`: Vue would turn '' and a missing value into a boolean
  { name: 'ValueCell', props: { value: {}, unit: {}, stale: { type: Boolean } } },
);
