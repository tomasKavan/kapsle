/** The built command `kapsle run` as a process, in an install-like layout (basics/01 §3). */
import { spawn, type ChildProcess } from 'node:child_process';
import { cp, mkdir, readFile, symlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { onTestFinished } from 'vitest';

import type { E2eContext } from './context.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
/** The package of the daemon. */
export const MAIN: string = path.join(REPO, 'packages/main');

interface PackageJson {
  readonly bin?: Readonly<Record<string, string>>;
  readonly dependencies: Readonly<Record<string, string>>;
}
const isPackageJson = (value: unknown): value is PackageJson =>
  typeof value === 'object' && value !== null && 'dependencies' in value;

export async function mainPackage(): Promise<PackageJson> {
  const json: unknown = JSON.parse(await readFile(path.join(MAIN, 'package.json'), 'utf8'));
  if (!isPackageJson(json)) throw new Error('not the manifest');
  return json;
}

/** An install of `kapsle`. */
export interface KapsleInstall {
  /** The file of the bin. */
  readonly bin: string;
  /** The built-in root. */
  readonly builtInRoot: string;
}

/**
 * `kapsle` as npm lays it out, under `dir`: the built package with its built-ins in its own
 * `node_modules`, and the third-party packages beside it. `builtIns` are those a daemon needs
 * beside what `kapsle` imports.
 */
export async function installKapsle(
  dir: string,
  builtIns: readonly string[],
): Promise<KapsleInstall> {
  const modules = path.join(dir, 'install', 'node_modules');
  const root = path.join(modules, 'kapsle');
  const builtInRoot = path.join(root, 'node_modules');
  const json = await mainPackage();
  await mkdir(path.join(builtInRoot, '@kapsle'), { recursive: true });
  // copied, not linked: `kapsle` finds its built-in root from where its own files are
  await cp(path.join(MAIN, 'dist'), path.join(root, 'dist'), { recursive: true });
  await cp(path.join(MAIN, 'package.json'), path.join(root, 'package.json'));

  for (const name of [...Object.keys(json.dependencies), ...builtIns]) {
    const own = name.startsWith('@kapsle/');
    const from = own
      ? path.join(REPO, 'packages', name.slice('@kapsle/'.length))
      : path.join(REPO, 'node_modules', name);
    await symlink(from, path.join(own ? builtInRoot : modules, name));
  }

  const bin = json.bin?.['kapsle'];
  if (bin === undefined) throw new Error('the package declares no bin `kapsle`');
  return { bin: path.join(root, bin), builtInRoot };
}

/** A started `kapsle run`. */
export interface KapsleProcess {
  readonly child: ChildProcess;
  /** The exit code, or the signal that ended it. */
  readonly exit: Promise<number | string | null>;
  /** What it wrote so far. */
  output(): string;
}

/** `kapsle run`, with only what it needs in its environment; killed when the test ends. */
export function runKapsle(ctx: E2eContext, { bin }: KapsleInstall): KapsleProcess {
  const child = spawn(process.execPath, [bin, 'run'], {
    env: { HOME: ctx.dir, ...ctx.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  const collect = (chunk: unknown): void => {
    output += String(chunk);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  const exit = new Promise<number | string | null>((resolve) => {
    child.on('close', (code, signal) => {
      resolve(code ?? signal);
    });
  });
  onTestFinished(async () => {
    child.kill('SIGKILL');
    await exit;
  });
  return { child, exit, output: () => output };
}
