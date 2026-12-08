// Design tokens. Names follow Nuxt UI v4's semantic CSS variables loosely
// (--ui-bg, --ui-text-muted …) so the move to the real app is a rename, not a rethink.
export const light = {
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
  // charts: categorical series, never green or red — those mean success and error (16-01-02 §3.3)
  'chart-1': '#2563eb', 'chart-2': '#0d9488', 'chart-3': '#d97706', 'chart-4': '#7c3aed', 'chart-5': '#db2777', 'chart-6': '#475569',
};

export const dark = {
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
  'chart-1': '#60a5fa', 'chart-2': '#2dd4bf', 'chart-3': '#fbbf24', 'chart-4': '#a78bfa', 'chart-5': '#f472b6', 'chart-6': '#94a3b8',
};
