import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { browserColorMode } from './browser-color-mode.js';

/** The `classList` of the page, as far as a theme needs it. */
class FakeClassList {
  readonly names = new Set<string>();

  add(...names: readonly string[]): void {
    for (const name of names) this.names.add(name);
  }
  remove(...names: readonly string[]): void {
    for (const name of names) this.names.delete(name);
  }
  contains(name: string): boolean {
    return this.names.has(name);
  }
  toggle(name: string, force = !this.names.has(name)): boolean {
    if (force) this.names.add(name);
    else this.names.delete(name);
    return force;
  }
  replace(from: string, to: string): boolean {
    if (!this.names.delete(from)) return false;
    this.names.add(to);
    return true;
  }
}

/** `prefers-color-scheme: dark` of the system. */
class FakeDarkQuery extends EventTarget {
  matches = false;

  set(dark: boolean): void {
    this.matches = dark;
    this.dispatchEvent(new Event('change'));
  }
}

describe('browserColorMode', () => {
  let page: FakeClassList;
  let system: FakeDarkQuery;

  beforeEach(() => {
    page = new FakeClassList();
    page.add('other');
    system = new FakeDarkQuery();
    vi.stubGlobal('document', { documentElement: { classList: page } });
    vi.stubGlobal('window', { matchMedia: () => system });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Nuxt UI and the CSS of a plugin apply `dark:` below `.dark` and `light:` below `.light`
  it.each(['light', 'dark'] as const)(
    '[34-02-02 §6] the page has the class of the theme the user chose, and only that one: %s',
    (choice) => {
      const mode = browserColorMode();
      mode.choose(choice === 'light' ? 'dark' : 'light');

      mode.choose(choice);

      expect([...page.names].sort()).toEqual([choice, 'other'].sort());
    },
  );

  it('[34-02-02 §6] with auto the page has the class of the theme of the system, from the start', () => {
    browserColorMode();
    const atStart = [...page.names].sort();

    system.set(true);
    const afterDark = [...page.names].sort();
    system.set(false);

    expect(atStart).toEqual(['light', 'other']);
    expect(afterDark).toEqual(['dark', 'other']);
    expect([...page.names].sort()).toEqual(['light', 'other']);
  });
});
