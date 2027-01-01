/**
 * The built declarations of the published packages other than `kapsle`, which `pkg01` checks as
 * installed (basics/01 §3.1). They are compiled inside the workspace.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, test } from 'vitest';

import { sh } from '../harness/shell.js';
import { typeCheck } from '../harness/type-check.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));

// A build and a type check take real time.
const BUILD = 600_000;
const CHECK = { timeout: 120_000 };

describe('the published types', () => {
  beforeAll(async () => {
    await sh('npm', ['run', 'build'], REPO);
  }, BUILD);

  test.each(['unipi', 'client', 'ui-sdk'])(
    '[basics/01 §3.1] the built `.d.ts` of `@kapsle/%s` compile with plain `strict`',
    CHECK,
    async (name) => {
      const entry = path.join(REPO, 'packages', name, 'dist/index.d.ts');

      await expect(typeCheck(entry, REPO)).resolves.toBe('');
    },
  );

  test.each<[string, string | undefined]>([
    ['[basics/01 §3.1] with plain `strict`', undefined],
    ['[34-02-03 §6.5] without the DOM library', 'ES2023'],
  ])('%s the built `.d.ts` of `@kapsle/ui-sdk/descriptor` compiles', CHECK, async (_name, lib) => {
    const entry = path.join(REPO, 'packages/ui-sdk/dist/descriptor.d.ts');

    await expect(typeCheck(entry, REPO, lib)).resolves.toBe('');
  });
});
