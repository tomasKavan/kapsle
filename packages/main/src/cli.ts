#!/usr/bin/env node
/** The bin `kapsle` (basics/01 §3.4). */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import { processEnvironment } from './config/process-environment.js';
import { drainStream } from './drain-stream.js';
import { runCommand } from './run-command.js';

const manifest = z.object({ version: z.string() });

async function main(args: readonly string[]): Promise<number> {
  if (args.length !== 1 || args[0] !== 'run') {
    process.stderr.write('usage: kapsle run\n');
    return 1;
  }
  // the parent of `dist/`
  const root = new URL('../', import.meta.url);
  const text = await readFile(new URL('package.json', root), 'utf8');
  const { version } = manifest.parse(JSON.parse(text));
  return runCommand({
    nodeVersion: process.versions.node,
    env: processEnvironment(),
    platform: process.platform,
    homeDir: homedir(),
    packageRoot: fileURLToPath(root),
    kapsleVersion: version,
  });
}

const code = await main(process.argv.slice(2)).catch((error: unknown) => {
  const told = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`kapsle: ${told}\n`);
  return 1;
});
await Promise.all([drainStream(process.stdout), drainStream(process.stderr)]);
// not `exitCode`: a handle a plugin left open must not keep the process up
process.exit(code);
