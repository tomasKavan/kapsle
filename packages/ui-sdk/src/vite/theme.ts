/** The colours of one theme. A key is the CSS variable without `--`, as in the kit's `tokens.mjs`. */
export interface ThemeColors {
  readonly 'ui-bg': string;
  readonly 'ui-bg-muted': string;
  readonly 'ui-bg-elevated': string;
  readonly 'ui-bg-accented': string;
  readonly 'ui-border': string;
  readonly 'ui-border-accented': string;
  readonly 'ui-text': string;
  readonly 'ui-text-muted': string;
  readonly 'ui-text-dimmed': string;
  readonly 'ui-text-inverted': string;
  readonly 'ui-primary': string;
  readonly 'ui-success': string;
  readonly 'ui-warning': string;
  readonly 'ui-error': string;
  readonly 'ui-info': string;
  readonly 'ui-neutral': string;
  readonly 'ui-shadow': string;
  readonly 'chart-1': string;
  readonly 'chart-2': string;
  readonly 'chart-3': string;
  readonly 'chart-4': string;
  readonly 'chart-5': string;
  readonly 'chart-6': string;
}

/** A text size by its Tailwind name: `sm` is the class `text-sm`. There is no other size. */
export type TextSize = '2xs' | 'xs' | 'dense' | 'sm' | 'base' | 'lg' | 'mono';

/** A radius by its Tailwind name: badge, control, card, overlay, the top of a sheet. */
export type RadiusSize = 'sm' | 'md' | 'lg' | 'xl' | '2xl';

/** The size of a control by its Nuxt UI name; `md` is the default. */
export type ControlSize = 'md' | 'sm' | 'xs';

/** The look of the Inspector (34-02-02 §2–§7). Sizes are in px. */
export interface Theme {
  readonly light: ThemeColors;
  readonly dark: ThemeColors;
  readonly fontSans: string;
  readonly fontMono: string;
  readonly text: Readonly<Record<TextSize, number>>;
  readonly radius: Readonly<Record<RadiusSize, number>>;
  readonly controlHeight: Readonly<Record<ControlSize, number>>;
}

/** The theme the SPA and every plugin are built with. Its colours are those of the kit. */
export const theme: Theme = {
  light: {
    'ui-bg': '#ffffff',
    'ui-bg-muted': '#fafafa',
    'ui-bg-elevated': '#f4f4f5',
    'ui-bg-accented': '#e4e4e7',
    'ui-border': '#e4e4e7',
    'ui-border-accented': '#d4d4d8',
    'ui-text': '#18181b',
    'ui-text-muted': '#67676f',
    'ui-text-dimmed': '#a1a1aa',
    'ui-text-inverted': '#ffffff',
    'ui-primary': '#15803d',
    'ui-success': '#15803d',
    'ui-warning': '#b45309',
    'ui-error': '#c81e1e',
    'ui-info': '#2563eb',
    'ui-neutral': '#52525b',
    'ui-shadow': '0 1px 2px rgb(0 0 0 / .06), 0 4px 16px rgb(0 0 0 / .06)',
    'chart-1': '#2563eb',
    'chart-2': '#0d9488',
    'chart-3': '#d97706',
    'chart-4': '#7c3aed',
    'chart-5': '#db2777',
    'chart-6': '#475569',
  },
  dark: {
    'ui-bg': '#18181b',
    'ui-bg-muted': '#1f1f23',
    'ui-bg-elevated': '#27272a',
    'ui-bg-accented': '#3f3f46',
    'ui-border': '#2e2e33',
    'ui-border-accented': '#3f3f46',
    'ui-text': '#fafafa',
    'ui-text-muted': '#a1a1aa',
    'ui-text-dimmed': '#71717a',
    'ui-text-inverted': '#18181b',
    'ui-primary': '#4ade80',
    'ui-success': '#4ade80',
    'ui-warning': '#fbbf24',
    'ui-error': '#f87171',
    'ui-info': '#60a5fa',
    'ui-neutral': '#a1a1aa',
    'ui-shadow': '0 1px 2px rgb(0 0 0 / .4), 0 8px 24px rgb(0 0 0 / .35)',
    'chart-1': '#60a5fa',
    'chart-2': '#2dd4bf',
    'chart-3': '#fbbf24',
    'chart-4': '#a78bfa',
    'chart-5': '#f472b6',
    'chart-6': '#94a3b8',
  },
  fontSans: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  fontMono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  text: { '2xs': 11, xs: 12, dense: 13, sm: 14, base: 15, lg: 18, mono: 12.5 },
  radius: { sm: 5, md: 6, lg: 8, xl: 10, '2xl': 14 },
  controlHeight: { md: 32, sm: 28, xs: 24 },
};
