import { defineComponent, type DefineSetupFnComponent, type SlotsType } from 'vue';

import { notImplemented } from '../not-implemented.js';
import type { SlideoverPanels } from './slideover-panels.js';

/** The props of {@link SlideoverStack}. */
export interface SlideoverStackProps {
  /** With `v-model:panels`, or from the URL of the view. */
  readonly panels: SlideoverPanels;
}

/**
 * The slideovers of a view (34-02-01 §6): at the right, the second level over the first; on a phone
 * each is a full page. The back arrow and Escape close the upper level, the close button all.
 *
 * The slot `<id>` is the content of a panel, `<id>-footer` its buttons.
 *
 * ```vue
 * <SlideoverStack v-model:panels="panels">
 *   <template #device>…</template>
 *   <template #settings>…</template>
 *   <template #settings-footer><ActionButton label="Save" @click="save" /></template>
 * </SlideoverStack>
 * ```
 */
export const SlideoverStack: DefineSetupFnComponent<
  SlideoverStackProps,
  { 'update:panels': (panels: SlideoverPanels) => void },
  SlotsType<Record<string, undefined>>
> = defineComponent((props: SlideoverStackProps) => notImplemented('SlideoverStack', props), {
  name: 'SlideoverStack',
  props: { panels: { required: true } },
  emits: ['update:panels'],
});
