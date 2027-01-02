/** The ports the harness gives to a test: nobody else can take them before the test ends. */
import { mkdir, readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import path from 'node:path';

import { expect, onTestFinished } from 'vitest';
import { z } from 'zod';

import { e2e, makeConfig } from '../harness/define.js';
import { freePortIn } from '../harness/free-port.js';
import { givenByOs } from '../harness/os-ports.js';
import { sh } from '../harness/shell.js';
import { workspace } from '../harness/workspace-copy.js';
import { freePort } from '../harness/ws.js';

const config = makeConfig({
  id: 'free-port',
  title: 'the free ports of the harness',
  description: 'Which ports `freePort()` returns, and who else can get them',
});

const MANY = 400;
/** Of `bootstrap`, of the api `ws`, and the lock of the first. */
const FIXED_PORTS = [8088, 8401, 18_088];
/** Three ports that no other test uses: outside those of `freePort()` and of the OS. */
const SMALL = { from: 16_000, to: 16_002 };
const NO_PORT = /no free port/;

const PROCESSES = ['p1', 'p2', 'p3', 'p4'];
const PORTS_PER_PROCESS = 100;
/** Each process starts npm and Vitest. Generous upper bounds. */
const NESTED_TIMEOUT_MS = 120_000;
const WAIT_FOR_OTHERS_MS = 60_000;

const takeMany = (): Promise<number[]> =>
  Promise.all(Array.from({ length: MANY }, () => freePort()));

const close = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });

/** Rejects when the port is taken. Closed after the test. @param host left out: all addresses */
async function listen(port: number, host?: string): Promise<Server> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port, host }, resolve);
  });
  onTestFinished(() => close(server));
  return server;
}

/** Below the timeout of a test: a server that never answers fails the check, not the whole run. */
const FETCH_DEADLINE_MS = 3_000;

/** Why `fetch` got no answer. */
const fetchFailure = (port: number): Promise<string> =>
  fetch(`http://127.0.0.1:${String(port)}/`, {
    signal: AbortSignal.timeout(FETCH_DEADLINE_MS),
  }).then(
    () => 'an answer',
    (error: unknown) => String(error instanceof Error ? (error.cause ?? error) : error),
  );

/** A test that takes ports and keeps them until each of the processes has its own. */
const processCase = (name: string, dir: string): string => `
  import { readdir, writeFile } from 'node:fs/promises';
  import { expect, test, vi } from 'vitest';
  import { freePort } from '../harness/ws.js';
  const DIR = ${JSON.stringify(dir)};
  test('takes ports', { timeout: ${String(NESTED_TIMEOUT_MS)} }, async () => {
    const calls = Array.from({ length: ${String(PORTS_PER_PROCESS)} }, () => freePort());
    await writeFile(DIR + '/${name}', JSON.stringify(await Promise.all(calls)));
    await vi.waitFor(
      async () => expect(await readdir(DIR)).toHaveLength(${String(PROCESSES.length)}),
      { timeout: ${String(WAIT_FOR_OTHERS_MS)}, interval: 50 },
    );
  });
`;

e2e(config, (test) => {
  test('[basics/03 §2.3] a free port is none the OS gives to a connection or to port 0', async () => {
    const address = (await listen(0, '127.0.0.1')).address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    // shows that the range is read right
    expect(await givenByOs([address.port])).toEqual([address.port]);

    expect(await givenByOs(await takeMany())).toEqual([]);
  });

  test('[basics/03 §2.3] a free port is none of the fixed ports of the tests', async () => {
    const ports = await takeMany();

    expect(ports.filter((port) => FIXED_PORTS.includes(port))).toEqual([]);
  });

  test('[basics/03 §2.3] a free port is none that `fetch` refuses', async () => {
    // shows how a refused port fails
    expect(await fetchFailure(6000)).toContain('bad port');

    const failures = await Promise.all((await takeMany()).map(fetchFailure));

    expect(failures.filter((failure) => !failure.includes('ECONNREFUSED'))).toEqual([]);
  });

  test.for([
    ['127.0.0.1', '127.0.0.1'],
    ['0.0.0.0', '0.0.0.0'],
    ['all addresses', undefined],
  ] as const)('[basics/03 §2.3] a port in use is not returned: on %s', async ([, host]) => {
    await listen(SMALL.from, host);
    await listen(SMALL.to, host);

    // the one between them; then none is left, so no luck is needed to meet the used ones
    expect(await freePortIn(SMALL)).toBe(SMALL.from + 1);
    await expect(freePortIn(SMALL)).rejects.toThrow(NO_PORT);
  });

  test('[basics/03 §2.3] nobody listens on a free port: a connection is refused', async () => {
    const port = await freePort();

    expect(await fetchFailure(port)).toContain('ECONNREFUSED');
  });

  test.for(['127.0.0.1', '0.0.0.0'])(
    '[basics/03 §2.3] a server can listen on a free port: on %s',
    async (host) => {
      const port = await freePort();

      const server = await listen(port, host);

      expect(server.address()).toMatchObject({ address: host, port });
    },
  );

  test('[basics/03 §2.3] when no port is left it rejects and names the range', async () => {
    const taken = [await freePortIn(SMALL), await freePortIn(SMALL), await freePortIn(SMALL)];
    expect(taken.toSorted()).toEqual([SMALL.from, SMALL.from + 1, SMALL.to]);

    const failure = freePortIn(SMALL);

    await expect(failure).rejects.toThrow(NO_PORT);
    await expect(failure).rejects.toThrow(`${String(SMALL.from)} to ${String(SMALL.to)}`);
  });

  test('[basics/03 §2.3] calls at the same time in one test get different ports', async () => {
    const ports = await takeMany();

    expect(new Set(ports).size).toBe(MANY);
  });

  test(
    '[basics/03 §2.3] processes at the same time get different ports',
    { timeout: NESTED_TIMEOUT_MS },
    async ({ ctx }) => {
      const dir = path.join(ctx.dir, 'ports');
      await mkdir(dir);
      const fileOf = (name: string): string => `tests/e2e/sim/${name}.test.ts`;
      const root = await workspace(
        ctx.dir,
        Object.fromEntries(PROCESSES.map((name) => [fileOf(name), processCase(name, dir)])),
      );

      await Promise.all(
        PROCESSES.map((name) =>
          sh('npm', ['run', 'test:simulate', '--', '--run', fileOf(name)], root),
        ),
      );

      const texts = await Promise.all(
        PROCESSES.map((name) => readFile(path.join(dir, name), 'utf8')),
      );
      const ports = texts.flatMap((text) => z.array(z.number()).parse(JSON.parse(text)));
      expect(ports).toHaveLength(PROCESSES.length * PORTS_PER_PROCESS);
      expect(new Set(ports).size).toBe(ports.length);
    },
  );

  test('[basics/03 §2.3] a port stays reserved while its server stops and starts again', async () => {
    const only = { from: SMALL.from, to: SMALL.from };
    const port = await freePortIn(only);
    await close(await listen(port, '127.0.0.1'));

    await expect(freePortIn(only)).rejects.toThrow(NO_PORT);

    await expect(listen(port, '127.0.0.1')).resolves.toBeDefined();
  });
});
