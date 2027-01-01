/**
 * The SPA that `npm run build` writes to `packages/ui/dist` and the packed `@kapsle/ui-sdk/vite`
 * (34-02-03 §6, basics/03 §1.2.9). Read as files; a browser opens the SPA in `tests/e2e/ui`.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHARED_LIBRARIES, theme } from '@kapsle/ui-sdk/vite';
import { parseSync } from 'vite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { sh } from '../harness/shell.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const DIST = path.join(REPO, 'packages/ui/dist');
/** Served at `/ui/`. */
const SPA = path.join(DIST, 'spa');
const MODULES = path.join(REPO, 'node_modules');

// Builds take real time.
const BUILD = 600_000;

/** The file names of 34-02-03 §6.2, without the hash. */
const FILE_NAMES: Readonly<Record<string, string>> = {
  vue: 'vue',
  'vue-router': 'vue-router',
  '@nuxt/ui': 'nuxt-ui',
  '@kapsle/ui-sdk': 'ui-sdk',
  '@kapsle/client': 'client',
};

const member = (value: unknown, key: string): unknown => Reflect.get(Object(value), key);

interface Tag {
  readonly name: string;
  readonly attributes: ReadonlyMap<string, string>;
  /** What is between the tags of a `script`. */
  readonly text: string;
  readonly index: number;
}

/** The `script` and `link` tags of a page, in order. */
const tagsOf = (html: string): Tag[] =>
  [
    ...html
      .replace(/<!--[\s\S]*?-->/g, '')
      .matchAll(/<(script|link)\b([^>]*)>(?:([\s\S]*?)<\/script>)?/g),
  ].map(([, name = '', attributes = '', text = ''], index) => ({
    name,
    attributes: new Map(
      [...attributes.matchAll(/([\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].map(
        ([, key = '', a, b, c]) => [key, a ?? b ?? c ?? ''],
      ),
    ),
    text: name === 'script' ? text : '',
    index,
  }));

/** The file behind a URL of the SPA. */
function fileOf(url: string): string {
  expect(url).toMatch(/^\/ui\//);
  return path.join(SPA, url.slice('/ui/'.length));
}

describe('the build of the SPA', () => {
  const STALE = path.join(SPA, 'assets/old-0a1b2c3d.js');

  beforeAll(async () => {
    // a file of an earlier build
    await mkdir(path.dirname(STALE), { recursive: true });
    await writeFile(STALE, 'export {};\n');
    await sh('npm', ['run', 'build'], REPO);
  }, BUILD);

  const html = (): string => readFileSync(path.join(SPA, 'index.html'), 'utf8');
  const filesOf = (ending: string): string[] =>
    readdirSync(SPA, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith(ending))
      .map((file) => path.join(SPA, file));
  const scripts = (): Tag[] => tagsOf(html()).filter(({ name }) => name === 'script');
  const isModule = ({ attributes }: Tag): boolean => attributes.get('type') === 'module';

  function importMapTag(): Tag {
    const [tag, ...more] = scripts().filter(({ attributes: a }) => a.get('type') === 'importmap');
    if (tag === undefined) throw new Error('index.html has no import map');
    expect(more).toEqual([]);
    return tag;
  }
  function importMap(): ReadonlyMap<string, string> {
    const imports = member(JSON.parse(importMapTag().text), 'imports');
    if (typeof imports !== 'object' || imports === null) throw new Error('the map has no imports');
    return new Map(
      Object.entries<unknown>({ ...imports }).map(([name, url]) => [name, String(url)]),
    );
  }
  function library(name: string): string {
    const url = importMap().get(name);
    if (url === undefined) throw new Error(`the import map has no ${name}`);
    return fileOf(url);
  }

  const moduleOf = (file: string): ReturnType<typeof parseSync>['module'] =>
    parseSync(file, readFileSync(file, 'utf8')).module;

  /** The names a file imports from, as written; not those of `import()`. */
  const specifiers = (file: string): string[] => {
    const { staticImports, staticExports } = moduleOf(file);
    return [
      ...staticImports.map(({ moduleRequest }) => moduleRequest.value),
      ...staticExports.flatMap(({ entries }) =>
        entries.flatMap(({ moduleRequest }) => moduleRequest?.value ?? []),
      ),
    ];
  };
  const isBare = (specifier: string): boolean => !/^([./]|\w+:)/.test(specifier);

  /** The files the browser loads with `file`, itself left out. */
  function loadedWith(file: string): Set<string> {
    const seen = new Set<string>();
    const queue = [file];
    for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
      for (const name of specifiers(at)) {
        const next = isBare(name)
          ? library(name)
          : name.startsWith('/')
            ? fileOf(name)
            : path.resolve(path.dirname(at), name);
        if (!seen.has(next)) queue.push(next);
        seen.add(next);
      }
    }
    return seen;
  }

  test('[34-02-03 §6.2] `npm run build` writes an `index.html` with its module script', () => {
    const sources = scripts()
      .filter(isModule)
      .map(({ attributes }) => attributes.get('src') ?? '');

    expect(sources).not.toEqual([]);
    for (const source of sources) expect(existsSync(fileOf(source)), source).toBe(true);
  });

  test('[34-02-03 §6.2] the import map has exactly the five shared libraries', () => {
    expect([...importMap().keys()].sort()).toEqual(Object.keys(FILE_NAMES).sort());
    expect([...SHARED_LIBRARIES].sort()).toEqual(Object.keys(FILE_NAMES).sort());
  });

  test.each(Object.entries(FILE_NAMES))(
    '[34-02-03 §6.2] `%s` is the file `/ui/assets/%s-<hash>.js`',
    (name, file) => {
      const url = importMap().get(name);

      expect(url).toMatch(new RegExp(`^/ui/assets/${file}-[\\w-]{6,}\\.js$`));
      expect(existsSync(library(name))).toBe(true);
    },
  );

  test('[34-02-03 §6.2] the import map is before the first module script and module preload', () => {
    // a browser ignores a map that comes after the first module it loads
    const modules = tagsOf(html()).filter(
      (tag) => isModule(tag) || tag.attributes.get('rel') === 'modulepreload',
    );

    expect(modules).not.toEqual([]);
    expect(importMapTag().index).toBeLessThan(Math.min(...modules.map(({ index }) => index)));
  });

  test.each([
    // an attribute the runtime sets on mount, and the default class of a link
    ['vue', 'data-v-app'],
    ['vue-router', 'router-link-exact-active'],
  ])('[34-02-03 §6.2] the code of `%s` is in one file, its own', (name, marker) => {
    const files = filesOf('.js').filter((file) => readFileSync(file, 'utf8').includes(marker));

    expect(files).toEqual([library(name)]);
  });

  test('[34-02-03 §6.2] the router, Nuxt UI and the SPA itself import that one Vue', () => {
    const [entry] = scripts().filter(isModule);
    const users = [
      library('vue-router'),
      library('@nuxt/ui'),
      fileOf(entry?.attributes.get('src') ?? ''),
    ];

    for (const file of users) expect([...loadedWith(file)], file).toContain(library('vue'));
  });

  test('[34-02-03 §6.2] every other import of a file is one the browser can load', () => {
    const files = filesOf('.js');
    expect(files).not.toEqual([]);

    const shared = importMap();
    const names = files.flatMap(specifiers).filter(isBare);
    expect(names.filter((name) => !shared.has(name))).toEqual([]);
    for (const file of files) {
      for (const loaded of loadedWith(file)) expect(existsSync(loaded), loaded).toBe(true);
    }
  });

  test('[34-02-03 §6.2] the file of `@nuxt/ui` exports its components, by their names in a template', () => {
    const names = moduleOf(library('@nuxt/ui')).staticExports.flatMap(({ entries }) =>
      entries.map(({ exportName }) => exportName.name),
    );

    // some of 34-02-02 §9
    expect(names).toEqual(
      expect.arrayContaining(['UButton', 'UBadge', 'UFormField', 'UTable', 'UModal', 'UDrawer']),
    );
  });

  test('[34-02-03 §7] the hash the build gives is the one of the import map in `index.html`', () => {
    const build: unknown = JSON.parse(readFileSync(path.join(DIST, 'spa-build.json'), 'utf8'));
    const hash = createHash('sha256').update(importMapTag().text, 'utf8').digest('base64');

    expect(build).toEqual({ importMapHash: `sha256-${hash}` });
  });

  test('[34-02-03 §7] the import map is the only inline script', () => {
    const inline = scripts().filter(({ attributes }) => !attributes.has('src'));

    expect(inline).toEqual([importMapTag()]);
    expect(html()).not.toMatch(/<[^>]+\son\w+\s*=/);
    expect(html()).not.toMatch(/=\s*["']?javascript:/);
  });

  test('[34-02-03 §6.4] `index.html` and the styles name no other host', () => {
    const styles = filesOf('.css').map((file) => readFileSync(file, 'utf8'));
    expect(styles).not.toEqual([]);

    const urls = [
      ...[...html().matchAll(/\b(?:src|href)\s*=\s*["']?([^"'\s>]+)/g)],
      ...styles.flatMap((css) => [
        ...css.matchAll(/url\(\s*["']?([^"')]+)/g),
        ...css.matchAll(/@import\s+["']([^"']+)/g),
      ]),
    ].map(([, url = '']) => url);
    expect(urls).not.toEqual([]);
    expect(urls.filter((url) => /^(\w+:)?\/\//.test(url))).toEqual([]);
  });

  test('[34-02-02 §2] the styles load no font', () => {
    const styles = filesOf('.css').map((file) => readFileSync(file, 'utf8'));

    expect(styles).not.toEqual([]);
    expect(styles.join('\n')).not.toContain('@font-face');
    expect(filesOf('.woff2')).toEqual([]);
  });

  test.each(['light', 'dark'] as const)(
    '[34-02-02 §3] the styles have the value of every token, %s',
    (name) => {
      const css = filesOf('.css')
        .map((file) => readFileSync(file, 'utf8'))
        .join('\n');
      const wrong = Object.entries<string>({ ...theme[name] }).filter(
        ([token, value]) => valueOnRoot(css, `--${token}`, name) !== plain(value),
      );

      expect(wrong).toEqual([]);
    },
  );

  test('[basics/01 §2] a build leaves no file of an earlier one', () => {
    expect(existsSync(path.join(SPA, 'index.html'))).toBe(true);
    expect(existsSync(STALE)).toBe(false);
  });
});

/** A value without what a minifier may change: `#FFF` and `#ffffff`, `rgb(0 0 0 / .06)` and `#0000000f`. */
const plain = (value: string): string =>
  value
    .toLowerCase()
    .replace(
      /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*[/,]\s*([\d.]+)(%?)\s*\)/g,
      (_all, r: string, g: string, b: string, alpha: string, percent: string) => {
        const share = Number(alpha) / (percent === '' ? 1 : 100);
        return `#${[Number(r), Number(g), Number(b), Math.round(share * 255)]
          .map((channel) => channel.toString(16).padStart(2, '0'))
          .join('')}`;
      },
    )
    .replace(/#([0-9a-f]{3,4})\b/g, (_all, digits: string) => `#${digits.replace(/./g, '$&$&')}`)
    .replace(/\s*,\s*/g, ',')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The value a custom property has on the root element in a theme. A rule outside a layer wins over
 * one in a layer, then the later one wins; the selectors here all weigh the same.
 */
function valueOnRoot(css: string, property: string, name: 'light' | 'dark'): string | undefined {
  const found: { readonly layered: boolean; readonly value: string }[] = [];
  const applies = (selector: string): boolean =>
    selector
      .split(',')
      .map((part) => part.trim())
      .some(
        (part) =>
          /^(:root|html)$/.test(part) || /^(:root|html)?\.(light|dark)$/.exec(part)?.[2] === name,
      );

  const walk = (text: string, layered: boolean): void => {
    let start = 0;
    for (let at = text.indexOf('{'); at !== -1; at = text.indexOf('{', start)) {
      let end = at + 1;
      for (let depth = 1; depth > 0 && end < text.length; end += 1) {
        if (text[end] === '{') depth += 1;
        else if (text[end] === '}') depth -= 1;
      }
      const head = text.slice(start, at).split(';').at(-1)?.trim() ?? '';
      const body = text.slice(at + 1, end - 1);
      if (/^@(layer|supports)\b/.test(head)) walk(body, layered || head.startsWith('@layer'));
      else if (applies(head)) {
        for (const declaration of body.split(';')) {
          const colon = declaration.indexOf(':');
          if (declaration.slice(0, colon).trim() === property) {
            found.push({ layered, value: plain(declaration.slice(colon + 1)) });
          }
        }
      }
      start = end;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''), false);

  return (found.filter(({ layered }) => !layered).at(-1) ?? found.at(-1))?.value;
}

describe('a package built on its own, in a clean clone', () => {
  let work = '';

  beforeAll(async () => {
    work = await realpath(await mkdtemp(path.join(tmpdir(), 'kapsle-clone-')));
  });

  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  });

  /** The files of the repository without any build output, and the modules npm installed. */
  async function cleanClone(name: string): Promise<string> {
    const clone = path.join(work, name);
    // what git knows and what is new, so the test runs before a commit too
    const listed = await sh(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard', 'packages', '*.json'],
      REPO,
    );
    for (const file of new Set(listed.split('\0'))) {
      if (file === '' || !existsSync(path.join(REPO, file))) continue;
      await cp(path.join(REPO, file), path.join(clone, file));
    }

    // our packages are links into the clone, all others are those of the repository
    const modules = path.join(clone, 'node_modules');
    await mkdir(path.join(modules, '@kapsle'), { recursive: true });
    for (const entry of await readdir(MODULES)) {
      if (entry === '@kapsle' || (entry.startsWith('.') && entry !== '.bin')) continue;
      await symlink(path.join(MODULES, entry), path.join(modules, entry));
    }
    for (const entry of await readdir(path.join(clone, 'packages'))) {
      await symlink(path.join(clone, 'packages', entry), path.join(modules, '@kapsle', entry));
    }
    return clone;
  }

  test(
    '[basics/01 §2] the build of `@kapsle/ui-sdk` writes every file its `exports` name',
    { timeout: BUILD },
    async () => {
      const clone = await cleanClone('ui-sdk');
      const dir = path.join(clone, 'packages/ui-sdk');

      await sh('npm', ['run', 'build', '--workspace', '@kapsle/ui-sdk'], clone);

      const manifest: unknown = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
      const entries = member(manifest, 'exports');
      if (typeof entries !== 'object' || entries === null) throw new Error('no `exports`');
      const files = Object.entries<unknown>({ ...entries })
        // not published (basics/03 §1.1.6)
        .filter(([name]) => !name.startsWith('./testing'))
        .flatMap(([, target]) => [member(target, 'types'), member(target, 'default')].map(String));
      expect(files).toContain('./dist/vite/index.js');
      expect(files.filter((file) => !existsSync(path.join(dir, file)))).toEqual([]);
    },
  );

  test(
    '[basics/01 §2] the build of `@kapsle/ui` writes the SPA, with no other build before it',
    { timeout: BUILD },
    async () => {
      const clone = await cleanClone('ui');

      await sh('npm', ['run', 'build', '--workspace', '@kapsle/ui'], clone);

      expect(existsSync(path.join(clone, 'packages/ui/dist/spa/index.html'))).toBe(true);
    },
  );
});

describe('the packed `@kapsle/ui-sdk`', () => {
  let work = '';

  beforeAll(async () => {
    work = await realpath(await mkdtemp(path.join(tmpdir(), 'kapsle-ui-sdk-')));
    await sh('npm', ['run', 'build'], REPO);
  }, BUILD);

  afterAll(async () => {
    await rm(work, { recursive: true, force: true });
  });

  test(
    '[34-02-03 §6.5] its preset builds a plugin with `vite build`, styles too',
    { timeout: BUILD },
    async () => {
      // everything npm would install, and our package from its tarball
      const modules = path.join(work, 'node_modules');
      await mkdir(path.join(modules, '@kapsle'), { recursive: true });
      for (const name of await readdir(MODULES)) {
        if (name.startsWith('.') || name === '@kapsle') continue;
        await symlink(path.join(MODULES, name), path.join(modules, name));
      }
      for (const name of ['client', 'module-sdk']) {
        await symlink(path.join(REPO, 'packages', name), path.join(modules, '@kapsle', name));
      }
      const packed: unknown = JSON.parse(
        await sh(
          'npm',
          ['pack', '--workspace', '@kapsle/ui-sdk', '--pack-destination', work, '--json'],
          REPO,
        ),
      );
      const tarball = path.join(work, String(member(member(packed, '0'), 'filename')));
      const sdk = path.join(modules, '@kapsle/ui-sdk');
      await mkdir(sdk);
      await sh('tar', ['-xzf', tarball, '-C', sdk, '--strip-components=1'], work);

      await mkdir(path.join(work, 'src/inspector'), { recursive: true });
      for (const [file, text] of [
        ['package.json', '{ "name": "@acme/kapsle-solar", "type": "module" }'],
        [
          'vite.config.js',
          `import { inspectorPreset } from '@kapsle/ui-sdk/vite';
export default { plugins: [inspectorPreset()] };`,
        ],
        [
          'src/inspector/entry.ts',
          `export default { routes: [{ path: '', component: () => import('./Board.vue') }] };`,
        ],
        [
          'src/inspector/Board.vue',
          '<template><UButton class="mt-[13px] text-dense">Go</UButton></template>',
        ],
      ] as const) {
        await writeFile(path.join(work, file), `${text}\n`);
      }
      await sh(process.execPath, [path.join(modules, 'vite/bin/vite.js'), 'build'], work);

      const out = path.join(work, 'dist/inspector');
      expect(existsSync(path.join(out, 'entry.js'))).toBe(true);
      const css = readFileSync(path.join(out, 'entry.css'), 'utf8');
      expect(css).toMatch(/margin-top:\s*13px/);
      expect(css).toMatch(/\.text-dense\s*\{/);
    },
  );
});
