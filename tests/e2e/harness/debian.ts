/** What the tests of the Debian packages share: the built files, and containers to install them in. */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, vi } from 'vitest';

import { BOOTSTRAP_PORT } from './bootstrap-port.js';
import { sh, tryRun, type Ended } from './shell.js';

export const REPO: string = fileURLToPath(new URL('../../../', import.meta.url));
export const DIST: string = path.join(REPO, 'dist');

/** How long to wait for the daemon. */
export const START = { timeout: 30_000, interval: 200 };

/** The lines after `FROM` for Debian with the NodeSource repository (basics/01 §3.3.1). */
export const WITH_NODESOURCE: readonly string[] = [
  'RUN apt-get update && apt-get install --yes --no-install-recommends ca-certificates',
  'ADD --chmod=644 https://deb.nodesource.com/gpgkey/nodesource.gpg.key /etc/apt/keyrings/nodesource.asc',
  'RUN echo "deb [signed-by=/etc/apt/keyrings/nodesource.asc] https://deb.nodesource.com/node_24.x nodistro main" > /etc/apt/sources.list.d/nodesource.list',
  'RUN apt-get update',
];

export const isObject = (x: unknown): x is Readonly<Record<string, unknown>> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

export async function readJson(file: string): Promise<Readonly<Record<string, unknown>>> {
  const json: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (!isObject(json)) throw new Error(`${file} holds no object`);
  return json;
}

/** Every file and link below `dir`, relative to it. */
export async function filesBelow(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)));
}

/** The files of the npm package in `unpacked` that `installed` does not have, or has changed. */
export async function differences(unpacked: string, installed: string): Promise<string[]> {
  const inside = new Set(await filesBelow(installed));
  const different: string[] = [];
  for (const file of await filesBelow(unpacked)) {
    if (!inside.has(file)) different.push(`missing: ${file}`);
    else {
      const before = await readFile(path.join(unpacked, file));
      if (!before.equals(await readFile(path.join(installed, file)))) {
        different.push(`changed: ${file}`);
      }
    }
  }
  return different;
}

/** The names in a field like `Depends`, with their versions. */
export const relations = (field: string): string[] => field.split(',').map((one) => one.trim());

/** The directives of a unit file, as `[Section] Name=value`. */
export function directives(text: string): string[] {
  const found: string[] = [];
  let section = '';
  for (const line of text.split('\n').map((raw) => raw.trim())) {
    if (/^\[.*\]$/.test(line)) section = line;
    else if (line !== '' && !/^[#;]/.test(line)) {
      const at = line.indexOf('=');
      found.push(`${section} ${line.slice(0, at).trim()}=${line.slice(at + 1).trim()}`);
    }
  }
  return found;
}

/** The package scripts in the control directory of a package. */
export const packageScripts = async (control: string): Promise<string[]> =>
  (await readdir(control)).filter((name) =>
    ['config', 'preinst', 'postinst', 'prerm', 'postrm'].includes(name),
  );

/** The lines of the package scripts in `control` that call npm. */
export async function npmCalls(control: string): Promise<string[]> {
  const calls: string[] = [];
  for (const name of await packageScripts(control)) {
    const lines = (await readFile(path.join(control, name), 'utf8')).split('\n');
    for (const line of lines) {
      if (!/^\s*#/.test(line) && /\b(npm|npx)\b/.test(line)) calls.push(`${name}: ${line}`);
    }
  }
  return calls;
}

export const docker = (...args: readonly string[]): Promise<string> => sh('docker', args, REPO);

/** Builds an image from the lines of a Dockerfile in the new directory `dir`; returns it. */
export async function buildImage(dir: string, lines: readonly string[]): Promise<string> {
  await mkdir(dir);
  await writeFile(path.join(dir, 'Dockerfile'), lines.join('\n'));
  return (await docker('build', '--quiet', dir)).trim();
}

/** A running container. */
export class Container {
  readonly #id: string;
  private constructor(id: string) {
    this.#id = id;
  }

  /** @param options more options of `docker run` */
  static async start(image: string, options: readonly string[] = []): Promise<Container> {
    const id = await docker('run', '--detach', '--init', ...options, image, 'sleep', 'infinity');
    return new Container(id.trim());
  }

  /** Runs a command in it, whatever its exit code. */
  try(command: readonly string[], user = 'root'): Promise<Ended> {
    const env = ['--env', 'LC_ALL=C', '--env', 'DEBIAN_FRONTEND=noninteractive'];
    return tryRun('docker', ['exec', '--user', user, ...env, this.#id, ...command], REPO);
  }

  /** Runs a command in it and returns its stdout, without the last line end. */
  async run(...command: readonly string[]): Promise<string> {
    const { code, stdout, stderr } = await this.try(command);
    if (code !== 0) throw new Error(`${command.join(' ')} failed\n${stdout}\n${stderr}`);
    return stdout.trimEnd();
  }

  /** Runs a shell script in it. */
  shell(script: string): Promise<string> {
    return this.run('sh', '-ec', script);
  }

  /** Copies a file of the host into `/root/`. */
  async copy(file: string): Promise<void> {
    await docker('cp', file, `${this.#id}:/root/`);
  }

  /** Starts a command that goes on; its output goes to `/tmp/output`. */
  async background(command: string, user: string): Promise<void> {
    const script = `exec ${command} >/tmp/output 2>&1`;
    await docker('exec', '--detach', '--user', user, this.#id, 'sh', '-c', script);
  }

  /** Keeps its file system as an image; returns the image. */
  async commit(): Promise<string> {
    return (await docker('commit', this.#id)).trim();
  }

  async remove(): Promise<void> {
    await docker('rm', '--force', '--volumes', this.#id);
  }
}

/** A container for one test. */
export async function container(image: string): Promise<Container> {
  const started = await Container.start(image);
  onTestFinished(() => started.remove());
  return started;
}

/** Owner, group and mode, as `root:kapsle 640`. */
export const ownerAndMode = (box: Container, file: string): Promise<string> =>
  box.run('stat', '--format', '%U:%G %a', file);

const FETCH = `
  const [url, init] = process.argv.slice(1);
  const response = await fetch(url, JSON.parse(init));
  const location = response.headers.get('location');
  console.log(JSON.stringify({ status: response.status, location, body: await response.text() }));`;

export interface Answer {
  readonly status: unknown;
  /** The `location` header; `null` without one. */
  readonly location: unknown;
  readonly body: string;
}

/** Asks bootstrap, or the api on `port`, from inside the container. */
export async function ask(
  box: Container,
  at: string,
  init: RequestInit = {},
  port: number = BOOTSTRAP_PORT,
): Promise<Answer> {
  const url = `http://127.0.0.1:${String(port)}${at}`;
  const args = ['--input-type=module', '--eval', FETCH, url, JSON.stringify(init)];
  const answer: unknown = JSON.parse(await box.run('node', ...args));
  if (!isObject(answer)) throw new Error('no answer');
  return {
    status: answer['status'],
    location: answer['location'],
    body: String(answer['body']),
  };
}

/** The port that `setUp` gives the WS API. */
export const WS_PORT = 8080;

/** `POST /setup` with a port for the WS API (03 §6.3). */
export const setUp = (box: Container): Promise<Answer> =>
  // 503 while the link of `bootstrap` to `main` still connects (29 §8)
  vi.waitFor(async () => {
    const answer = await ask(box, '/setup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ port: WS_PORT }),
    });
    expect(answer.status).not.toBe(503);
    return answer;
  }, START);

/** What systemd does before the start: `RuntimeDirectory` and `LogsDirectory`. */
export const serviceDirectories = (box: Container): Promise<string> =>
  box.shell(`
    install -d -o kapsle -g kapsle -m 0750 /run/kapsle
    install -d -o kapsle -g kapsle -m 0755 /var/log/kapsle`);

/** Starts the daemon and waits for the answer to `GET /`, which it returns. */
export async function startDaemon(box: Container, user: string): Promise<Answer> {
  await serviceDirectories(box);
  await box.background('kapsle run', user);
  try {
    return await vi.waitFor(async () => {
      const answer = await ask(box, '/');
      expect(answer.status).toBe(200);
      return answer;
    }, START);
  } catch (error) {
    const output = await box.run('cat', '/tmp/output');
    throw new Error(`the daemon does not answer\n${output}`, { cause: error });
  }
}
