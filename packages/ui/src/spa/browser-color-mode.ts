import { createColorMode, type ColorMode } from './color-mode.js';

/** The colour mode of this page: `prefers-color-scheme`, and the class `light` or `dark` of Nuxt UI. */
export function browserColorMode(): ColorMode {
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  return createColorMode(
    {
      isDark: () => query.matches,
      onChange(listener) {
        query.addEventListener('change', listener);
        return () => {
          query.removeEventListener('change', listener);
        };
      },
    },
    (dark) => {
      const { classList } = document.documentElement;
      classList.toggle('dark', dark);
      classList.toggle('light', !dark);
    },
  );
}
