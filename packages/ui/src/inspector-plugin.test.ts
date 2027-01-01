import { readFile } from 'node:fs/promises';
import { createKit } from '@kapsle/module-sdk';
import { wsExtensionKind } from '@kapsle/ws-kit';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { inspectorPlugin } from './inspector-plugin.js';

const packageJson = z.object({
  kapsle: z.object({
    contributes: z.array(
      z.object({ kind: z.string(), id: z.string(), path: z.string(), export: z.string() }),
    ),
  }),
});

const descriptor = () =>
  inspectorPlugin(createKit('ws-extension', { definition: wsExtensionKind }));

describe('the `inspector` plugin', () => {
  it('[34 §2] `ui` contributes the ws-extension `inspector`; its export passes the guard', async () => {
    const { kapsle } = packageJson.parse(
      JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')),
    );
    const entry = kapsle.contributes.find(
      ({ kind, id }) => kind === 'ws-extension' && id === 'inspector',
    );
    expect(entry?.path).toMatch(/^\.\/dist\/.+\.js$/);

    // the source of the built module the entry names
    const source = entry?.path.replace('./dist/', './').replace(/\.js$/, '.ts') ?? '';
    const module = z
      .record(z.string(), z.unknown())
      .parse(await import(new URL(source, import.meta.url).href));
    expect(module[entry?.export ?? '']).toBe(inspectorPlugin);

    const made = await descriptor();
    expect(wsExtensionKind.guard(made, 'inspector')).toBe(made);
  });

  it('[34 §2] its config is empty', async () => {
    const { config } = await descriptor();

    expect(config.codec.validate({})).toBe(true);
    expect(config.codec.decode({})).toEqual({});
  });
});
