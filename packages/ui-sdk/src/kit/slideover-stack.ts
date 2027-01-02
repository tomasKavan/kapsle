import {
  defineComponent,
  h,
  resolveComponent,
  type DefineSetupFnComponent,
  type SlotsType,
  type VNode,
} from 'vue';

import { panelButtons } from './panel-buttons.js';
import { closePanel, type SlideoverPanels } from './slideover-panels.js';
import { useIsLive } from './use-is-live.js';
import { useText } from './use-text.js';

/** The props of {@link SlideoverStack}. */
export interface SlideoverStackProps {
  /** With `v-model:panels`, or from the URL of the view. */
  readonly panels: SlideoverPanels;
}

/** 460 and 500 wide (34-02-01 §6); below 768 px the whole width. */
const WIDTHS = { 1: 'md:w-115', 2: 'md:w-125' } as const;

/** The focus goes to the panel itself: on its first button it would open the tooltip. */
function focusPanel(event: Event): void {
  event.preventDefault();
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
}

/**
 * The slideovers of a view (34-02-01 §6): at the right, the second level over the first; on a phone
 * each is a full page. The back arrow and Escape close the upper level, the close button all.
 *
 * The slot `<id>` is the content of a panel, `<id>-footer` its buttons. Without a connection the
 * controls in both are disabled (34 §3).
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
  SlotsType<Record<string, () => VNode[]>>
> = defineComponent(
  (props: SlideoverStackProps, { slots, emit }) => {
    const text = useText();
    const isLive = useIsLive();
    // a panel is drawn in `body`, outside the fieldset of the frame
    const controls = (content: VNode[] | undefined): VNode =>
      h('fieldset', { class: 'contents', disabled: !isLive.value }, content);

    return () =>
      props.panels.map(({ id, title }, i) => {
        const level = i === 0 ? 1 : 2;
        const close = (): void => {
          emit('update:panels', closePanel(props.panels, level));
        };
        const footer = slots[`${id}-footer`];
        return h(
          resolveComponent('USlideover'),
          {
            key: id,
            open: true,
            title,
            // its own close button closes one level
            close: false,
            content: { onOpenAutoFocus: focusPanel },
            ui: {
              content: `sm:max-w-none ${WIDTHS[level]}`,
              header: 'min-h-13 gap-2 px-4 py-2 sm:px-4',
              wrapper: 'min-w-0 flex-1',
              title: 'truncate',
              body: 'sm:p-4',
              footer: 'justify-end gap-2 px-4 py-3 sm:px-4',
            },
            'onUpdate:open': close,
          },
          {
            actions: () =>
              panelButtons({
                back: level === 1 ? 'phone' : 'always',
                onBack: close,
                onClose: () => {
                  emit('update:panels', []);
                },
                text,
              }),
            body: () => controls(slots[id]?.()),
            ...(footer === undefined ? {} : { footer: () => controls(footer()) }),
          },
        );
      });
  },
  {
    name: 'SlideoverStack',
    props: { panels: { required: true } },
    emits: ['update:panels'],
  },
);
