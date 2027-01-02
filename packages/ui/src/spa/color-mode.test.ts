import { describe, expect, it } from 'vitest';

import { createColorMode, type ColorMode, type SystemColorMode } from './color-mode.js';

class FakeSystem implements SystemColorMode {
  readonly #listeners = new Set<() => void>();
  #dark: boolean;

  constructor(dark: boolean) {
    this.#dark = dark;
  }

  get listeners(): number {
    return this.#listeners.size;
  }

  isDark(): boolean {
    return this.#dark;
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  set(dark: boolean): void {
    this.#dark = dark;
    for (const listener of [...this.#listeners]) listener();
  }
}

/** A colour mode and the themes it put on the page, in order; `true` is dark. */
function start(systemIsDark: boolean): {
  system: FakeSystem;
  shown: boolean[];
  mode: ColorMode;
} {
  const system = new FakeSystem(systemIsDark);
  const shown: boolean[] = [];
  const mode = createColorMode(system, (dark) => shown.push(dark));
  return { system, shown, mode };
}

describe('createColorMode', () => {
  it.each([true, false])(
    '[34-02-02 §6] it starts with auto and shows the theme of the system, dark: %s',
    (dark) => {
      const { shown, mode } = start(dark);

      expect(mode.choice).toBe('auto');
      expect(shown).toEqual([dark]);
    },
  );

  it('[34-02-02 §6] auto follows the system when it changes', () => {
    const { system, shown } = start(false);

    system.set(true);
    system.set(false);

    expect(shown).toEqual([false, true, false]);
  });

  it.each([
    ['light', false],
    ['dark', true],
  ] as const)('[34-02-02 §6] %s stays, whatever the system does', (choice, dark) => {
    const { system, shown, mode } = start(!dark);

    mode.choose(choice);
    system.set(dark);
    system.set(!dark);

    expect(mode.choice).toBe(choice);
    expect(shown).toEqual([!dark, dark]);
  });

  it('[34-02-02 §6] back on auto it shows what the system has now, and follows again', () => {
    const { system, shown, mode } = start(false);
    mode.choose('light');
    system.set(true);

    mode.choose('auto');
    system.set(false);

    expect(mode.choice).toBe('auto');
    expect(shown).toEqual([false, true, false]);
  });

  it('[34-02-02 §6] after `stop` it no longer listens to the system', () => {
    const { system, shown, mode } = start(false);

    mode.stop();
    system.set(true);

    expect(system.listeners).toBe(0);
    expect(shown).toEqual([false]);
  });
});
