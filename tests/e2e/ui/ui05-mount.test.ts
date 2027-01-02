/**
 * `mountModule` of `@kapsle/ui-sdk/testing` (34-02-03 §6.5), used as the author of a plugin does: a
 * page of their own with their module and a fake host, bundled by Vite.
 */
import path from 'node:path';

import { hostPreset } from '@kapsle/ui-sdk/vite';
import type { Page } from 'playwright';
import { build, type Plugin } from 'vite';
import { beforeAll, expect } from 'vitest';

import { makeConfig } from '../harness/define.js';
import { gotoPlainPage } from '../harness/plain-page.js';
import { platform, uiE2e } from '../harness/platform-ui.js';
import { REPO } from '../harness/workspace-copy.js';

const config = makeConfig({
  id: 'ui-mount',
  title: 'the mount function for the tests of a module',
  description: 'A page without the SPA mounts the views of a module with a fake host',
});

const BUILD_TIMEOUT_MS = 60_000;

/** No such file: {@link testPage} gives its text. It is in the repository, so its imports resolve. */
const ENTRY = path.join(REPO, 'tests/e2e/ui/mount-page.js');
const SOURCE = `
import { useInspector } from '@kapsle/ui-sdk';
import { FakeAppHost, mountModule } from '@kapsle/ui-sdk/testing';
import { h, onUnmounted } from 'vue';

const host = new FakeAppHost({
  instance: { id: 'roof', label: 'Roof', config: { peakKw: 4 } },
  mounted: true,
});
const seen = { isFakeHost: undefined, unmounted: 0 };

const Board = {
  setup() {
    const own = useInspector();
    seen.isFakeHost = own === host;
    onUnmounted(() => { seen.unmounted += 1; });
    const save = () => own.notify({ mode: 'flash', tone: 'success', title: 'Saved' });
    return () => h('section', [
      h('h1', 'Board of ' + own.instance.id),
      h('button', { onClick: save }, 'Save'),
      h('button', { onClick: () => own.nav.to('history') }, 'History'),
    ]);
  },
};
const History = { render: () => h('h1', 'All of the history') };
const module = {
  routes: [
    { path: '', component: () => Promise.resolve(Board) },
    { path: 'history', component: () => Promise.resolve(History) },
  ],
};

let view;
globalThis.author = {
  async mount(path) {
    const into = document.body.appendChild(document.createElement('div'));
    view = await mountModule(module, { host, into, ...(path === undefined ? {} : { path }) });
  },
  unmount: () => view.unmount(),
  seen: () => seen,
  notifications: () => host.notifications.map(({ spec }) => spec),
  navigation: () => host.navigation,
};
`;

/** The page of the author, and `@nuxt/ui` as the host shares it: its npm root is for Nuxt only. */
function testPage(): Plugin {
  return {
    name: 'test-page',
    enforce: 'pre',
    resolveId: (id) => {
      if (id === ENTRY) return id;
      return id === '@nuxt/ui' ? { id: 'virtual:kapsle-nuxt-ui' } : undefined;
    },
    load: (id) => (id === ENTRY ? SOURCE : undefined),
  };
}

async function bundle(): Promise<string> {
  const built = await build({
    root: path.join(REPO, 'packages/ui'),
    configFile: false,
    logLevel: 'silent',
    publicDir: false,
    plugins: [testPage(), ...hostPreset()],
    build: {
      write: false,
      minify: false,
      rolldownOptions: { input: ENTRY, output: { format: 'iife' } },
    },
  });
  if (!('output' in built)) throw new Error('one build was asked for');
  const [script] = built.output;
  return script.code;
}

uiE2e(config, (test, profile) => {
  let script = '';
  beforeAll(async () => {
    script = await bundle();
  }, BUILD_TIMEOUT_MS);

  async function openAuthorPage(): Promise<Page> {
    const page = await platform.openPage(await platform.startNode(config), profile);
    await gotoPlainPage(page);
    await page.addScriptTag({ content: script });
    return page;
  }

  test('[34-02-03 §6.5] a view is mounted, and `useInspector()` in it is the fake host', async () => {
    const page = await openAuthorPage();

    await page.evaluate('author.mount()');

    // no wait: it is shown once the promise resolves
    expect(await page.getByRole('heading', { name: 'Board of roof' }).isVisible()).toBe(true);
    expect(await page.evaluate('author.seen()')).toMatchObject({ isFakeHost: true });
  });

  test('[34-02-03 §6.5] `path` picks the view', async () => {
    const page = await openAuthorPage();

    await page.evaluate("author.mount('history')");

    expect(await page.getByRole('heading', { name: 'All of the history' }).isVisible()).toBe(true);
    expect(await page.getByRole('heading', { name: 'Board of roof' }).count()).toBe(0);
  });

  test('[34-02-03 §6.5] a click in the view reaches the fake host', async () => {
    const page = await openAuthorPage();
    await page.evaluate('author.mount()');

    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('button', { name: 'History' }).click();

    expect(await page.evaluate('author.notifications()')).toEqual([
      { mode: 'flash', tone: 'success', title: 'Saved' },
    ]);
    expect(await page.evaluate('author.navigation()')).toEqual(['history']);
  });

  test('[34-02-03 §6.5] `unmount` removes the view and runs its `onUnmounted`', async () => {
    const page = await openAuthorPage();
    await page.evaluate('author.mount()');
    expect(await page.evaluate('author.seen()')).toMatchObject({ unmounted: 0 });

    await page.evaluate('author.unmount()');

    expect(await page.getByRole('heading', { name: 'Board of roof' }).count()).toBe(0);
    expect(await page.evaluate('author.seen()')).toMatchObject({ unmounted: 1 });
  });
});
