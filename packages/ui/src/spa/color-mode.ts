/** What the user picks in the gear menu; `auto` follows the system (34-02-02 §6). */
export type ColorModeChoice = 'light' | 'dark' | 'auto';

/** The theme of the system, `prefers-color-scheme` in a browser. */
export interface SystemColorMode {
  isDark(): boolean;
  /** @returns ends the subscription */
  onChange(listener: () => void): () => void;
}

/** The theme on screen. */
export interface ColorMode {
  readonly choice: ColorModeChoice;
  choose(choice: ColorModeChoice): void;
  /** Stops following the system. */
  stop(): void;
}

/**
 * Starts with `auto` and calls `show` at once, then at each change of the shown theme.
 *
 * @param show puts the theme on the page
 */
export function createColorMode(system: SystemColorMode, show: (dark: boolean) => void): ColorMode {
  let choice: ColorModeChoice = 'auto';
  let shown: boolean | undefined;

  const update = (): void => {
    const dark = choice === 'auto' ? system.isDark() : choice === 'dark';
    if (dark === shown) return;
    shown = dark;
    show(dark);
  };

  const stop = system.onChange(update);
  update();

  return {
    get choice() {
      return choice;
    },
    choose(next) {
      choice = next;
      update();
    },
    stop,
  };
}
