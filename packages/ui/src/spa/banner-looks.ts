import type { Tone } from '@kapsle/ui-sdk';

interface BannerLook {
  readonly icon: string;
  readonly classes: string;
}

/** The look of a banner in each tone. The classes are whole words: Tailwind reads them here. */
export const bannerLooks: Readonly<Record<Tone, BannerLook>> = {
  primary: { icon: 'info', classes: 'bg-primary/10 border-primary/30 text-soft-primary' },
  success: { icon: 'check', classes: 'bg-success/10 border-success/30 text-soft-success' },
  warning: { icon: 'alert', classes: 'bg-warning/10 border-warning/30 text-soft-warning' },
  error: { icon: 'x', classes: 'bg-error/10 border-error/30 text-soft-error' },
  info: { icon: 'info', classes: 'bg-info/10 border-info/30 text-soft-info' },
  neutral: { icon: 'info', classes: 'bg-neutral/10 border-neutral/30 text-soft-neutral' },
};
