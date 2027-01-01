/**
 * Lint and layering see the browser code of `ui`, `.vue` files too (basics/02). The tools read
 * files on disk, so each case puts probe files into `packages/ui/src` and takes them away again.
 */
import { rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, onTestFinished, test } from 'vitest';

import { sh, tryRun } from '../harness/shell.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));

// A build, a typed lint and a walk over all packages take real time.
const BUILD = 600_000;
const RUN = { timeout: 180_000 };

/** Writes probe files, relative to the repository, until the end of the test. */
async function probe(files: Readonly<Record<string, string>>): Promise<void> {
  onTestFinished(async () => {
    for (const file of Object.keys(files)) await rm(path.join(REPO, file), { force: true });
  });
  for (const [file, text] of Object.entries(files)) {
    await writeFile(path.join(REPO, file), `${text.trim()}\n`, { flag: 'wx' });
  }
}

const VIEW = 'packages/ui/src/spa/ProbeView.vue';
const BROWSER = 'packages/ui/src/spa/probe-browser.ts';
const NODE = 'packages/ui/src/probe-node.ts';

describe('eslint', () => {
  interface Message {
    readonly ruleId: string | null;
    readonly severity: number;
    readonly message: string;
  }
  const isList = (value: unknown): value is readonly { readonly messages: readonly Message[] }[] =>
    Array.isArray(value);

  /** The errors eslint reports in a file, with the configuration of the repository. */
  async function errorsIn(file: string): Promise<Message[]> {
    const eslint = path.join(REPO, 'node_modules/eslint/bin/eslint.js');
    const { stdout, stderr } = await tryRun(
      process.execPath,
      [eslint, '--format', 'json', file],
      REPO,
    );
    if (!stdout.startsWith('[')) throw new Error(`eslint gave no result\n${stdout}\n${stderr}`);
    const results: unknown = JSON.parse(stdout);
    if (!isList(results)) throw new Error('not a result of eslint');
    return results.flatMap(({ messages }) => messages).filter(({ severity }) => severity === 2);
  }

  test('[basics/02] it reports an `any` and a floating promise in a `.vue` file', RUN, async () => {
    await probe({
      [VIEW]: `
<script setup lang="ts">
const load = (value: any): Promise<string> => Promise.resolve(String(value));
load(1);
</script>

<template>
  <p>probe</p>
</template>`,
    });

    const rules = (await errorsIn(VIEW)).map(({ ruleId }) => ruleId);

    expect(rules).toContain('@typescript-eslint/no-explicit-any');
    // needs the types of the file
    expect(rules).toContain('@typescript-eslint/no-floating-promises');
  });

  test(
    '[basics/02] it accepts a `.vue` file that uses its script in the template',
    RUN,
    async () => {
      await probe({
        [VIEW]: `
<script setup lang="ts">
import { ref } from 'vue';

const count = ref(0);
</script>

<template>
  <p>{{ count }}</p>
</template>`,
      });
      const lint = await tryRun('npx', ['eslint', '--max-warnings', '0', VIEW], REPO);

      expect(lint.stdout + lint.stderr).toBe('');
      expect(lint.code).toBe(0);
    },
  );
});

describe('the layering', () => {
  beforeAll(async () => {
    // it resolves our packages through their `dist`
    await sh('npm', ['run', 'build'], REPO);
  }, BUILD);

  /** The violations `npm run layering` prints, each as `<rule>: <from> → <to>`. */
  async function violations(): Promise<string[]> {
    const { stdout, stderr } = await tryRun('npm', ['run', 'layering'], REPO);
    const output = stdout + stderr;
    expect(output).toMatch(/dependency violations|no dependency violations found/);
    return [...output.matchAll(/^\s*error\s+([\w-]+: .*)$/gm)].map((match) => match[1] ?? '');
  }

  test(
    '[basics/02] a forbidden import in a `.vue` file is a violation, and an allowed one is not',
    RUN,
    async () => {
      await probe({
        [VIEW]: `
<script setup lang="ts">
import type { RunnerFactory } from '@kapsle/main';
import type { Value } from '@kapsle/client';

defineProps<{ factory: RunnerFactory; value: Value }>();
</script>

<template>
  <p>probe</p>
</template>`,
      });

      const found = (await violations()).filter((line) => line.includes(VIEW));

      expect(found).toEqual([expect.stringMatching(/^layer-ui: .*packages\/main\//)]);
    },
  );

  test(
    '[basics/02] the browser code of `ui` may import the bundled `vue`, its Node code may not',
    RUN,
    async () => {
      const source = `import { ref } from 'vue';\n\nexport const count: unknown = ref(0);`;
      await probe({
        [VIEW]: `<script setup lang="ts">\n${source.replace('export ', '')}\n</script>\n\n<template>\n  <p>{{ count }}</p>\n</template>`,
        [BROWSER]: source,
        [NODE]: source,
      });

      const found = await violations();

      expect(found.filter((line) => line.includes(NODE))).toEqual([
        expect.stringMatching(/^not-to-dev-dep: /),
      ]);
      expect(found.filter((line) => line.includes('/spa/'))).toEqual([]);
    },
  );
});
