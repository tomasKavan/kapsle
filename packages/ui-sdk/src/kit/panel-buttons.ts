import { h, type VNode } from 'vue';

import { ActionButton } from './action-button.js';

/** What the header of a panel does, and where it has the back arrow. */
export interface PanelButtons {
  /** `phone`: only there, where a panel is a full page (34-02-01 §3). */
  readonly back: 'always' | 'phone';
  readonly onBack: () => void;
  readonly onClose: () => void;
}

/** The back arrow before the title of a panel and the close button after it, in a flex row. */
export function panelButtons({ back, onBack, onClose }: PanelButtons): readonly VNode[] {
  const look = { look: 'ghost', size: 'sm', iconOnly: true } as const;
  return [
    h(ActionButton, {
      ...look,
      class: ['order-first', back === 'phone' && 'md:hidden'],
      label: 'Back',
      icon: 'back',
      onClick: onBack,
    }),
    h(ActionButton, {
      ...look,
      class: 'max-md:hidden',
      label: 'Close',
      icon: 'close',
      onClick: onClose,
    }),
  ];
}
