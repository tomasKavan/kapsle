import { notImplemented } from '../not-implemented.js';

/** One open level of a slideover. */
export interface SlideoverPanel {
  /** Unique among the open ones. It names the slots of its content. */
  readonly id: string;
  readonly title: string;
}

/** The open levels, the lower one first. There are at most two (34-02-01 §6). */
export type SlideoverPanels =
  readonly [] | readonly [SlideoverPanel] | readonly [SlideoverPanel, SlideoverPanel];

/** A third level is refused. */
export type OpenedPanel =
  | { readonly ok: true; readonly panels: SlideoverPanels }
  | { readonly ok: false; readonly kind: 'too-many-levels' };

/** Opens `panel` over the open ones. */
export function openPanel(panels: SlideoverPanels, panel: SlideoverPanel): OpenedPanel {
  return notImplemented('openPanel', panels, panel);
}

/** Closes a level and the one over it. */
export function closePanel(panels: SlideoverPanels, level: 1 | 2): SlideoverPanels {
  return notImplemented('closePanel', panels, level);
}
