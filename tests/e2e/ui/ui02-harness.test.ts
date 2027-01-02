/**
 * The harness of the browser tests itself. The cases that must fail run in a Vitest of their own, in
 * a copy of the workspace; the tests here read its report and what it left.
 */
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, onTestFinished } from 'vitest';
import { z } from 'zod';

import { PROFILES, type BrowserProfile } from '../harness/browser-profile.js';
import { createE2eContext, type E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';
import { DutApi } from '../harness/dut-api.js';
import { isListening } from '../harness/is-listening.js';
import { nodeFiles } from '../harness/node-files.js';
import { givenByOs } from '../harness/os-ports.js';
import { gotoPlainPage } from '../harness/plain-page.js';
import { platform, uiE2e } from '../harness/platform-ui.js';
import { sh, tryRun } from '../harness/shell.js';
import type { UiNode } from '../harness/ui-node.js';
import { workspace } from '../harness/workspace-copy.js';

const config = makeConfig({
  id: 'ui-harness',
  title: 'the harness of the browser tests',
  description: 'Profiles, nodes, the requests a page may make, and what a failed case leaves',
});

/** 30 cases, each with a daemon and a page. A generous upper bound. */
const NESTED_TIMEOUT_MS = 300_000;
const API_DEADLINE_MS = 10_000;

/** It has the content security policy of 34-02-03 §7. */
const SPA = '/ui/';

const EXPECTED = {
  desktop: { engine: 'chromium', width: 1280, height: 800, touch: false },
  iphone: { engine: 'webkit', width: 390, height: 844, touch: true },
};

function apiOf(node: UiNode): DutApi {
  const api = new DutApi(`ws://127.0.0.1:${String(node.port)}/ws`, API_DEADLINE_MS);
  onTestFinished(() => {
    api.close();
  });
  return api;
}

uiE2e(config, (test, profile) => {
  test('[basics/03 §2.3] the page has the engine, the viewport and the touch of its profile', async () => {
    const node = await platform.startNode(config);
    const page = await platform.openPage(node, profile);
    await page.goto(SPA);

    expect({
      engine: page.context().browser()?.browserType().name(),
      width: await page.evaluate('innerWidth'),
      height: await page.evaluate('innerHeight'),
      touch: await page.evaluate("'ontouchstart' in window"),
    }).toEqual(EXPECTED[profile]);
    const userAgent = await page.evaluate('navigator.userAgent');
    if (profile === 'iphone') expect(userAgent).toContain('iPhone');
    else expect(userAgent).not.toContain('Mobile');
  });

  test('[basics/03 §2.3] openPage opens the given node, also beside another one', async () => {
    const nodes = [await platform.startNode(config), await platform.startNode(config)];
    for (const node of nodes) {
      const page = await platform.openPage(node, profile);
      const answer = await page.goto(SPA);
      expect(answer?.status()).toBe(200);
      expect(page.url()).toBe(`${node.url}${SPA}`);
    }
  });

  for (const [name, goto] of [
    ['the SPA', (page: Page) => page.goto(SPA)],
    ['a page without a policy', gotoPlainPage],
  ] as const) {
    test(`[basics/03 §2.3] ${name} may ask its node, \`data:\` and \`blob:\``, async () => {
      const node = await platform.startNode(config);
      const page = await platform.openPage(node, profile);
      await goto(page);

      const status = await page.evaluate("fetch('/ui/plugins.json').then((it) => it.status)");
      const socket = await page.evaluate(`new Promise((done) => {
        const ws = new WebSocket('ws://' + location.host + '/ws');
        ws.onopen = () => { done('open'); ws.close(); };
        ws.onerror = ws.onclose = () => done('no connection');
      })`);
      // whether the policy lets them load is 34-02-03; here they only must not fail the case
      await page.evaluate(`Promise.all([
        'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
        URL.createObjectURL(new Blob(['<svg/>'], { type: 'image/svg+xml' })),
      ].map((src) => new Promise((done) => {
        const image = new Image();
        image.onload = image.onerror = () => done();
        image.src = src;
      }))).then(() => undefined)`);

      expect({ status, socket }).toEqual({ status: 200, socket: 'open' });
    });
  }

  test('[basics/03 §2.3] an inline script the policy stops is no request', async () => {
    const node = await platform.startNode(config);
    const page = await platform.openPage(node, profile);
    await page.goto(SPA);

    const stopped = await page.evaluate(`new Promise((done) => {
      addEventListener('securitypolicyviolation', (event) => done(event.blockedURI));
      const script = document.createElement('script');
      script.textContent = 'globalThis.ran = true';
      document.head.append(script);
    })`);

    expect(stopped).toBe('inline');
  });
});

e2e({ ...config, title: `${config.title}: the node` }, (test) => {
  test('[basics/03 §2.3] a SET over the WS API arrives in the simulated unit', async () => {
    const node = await platform.startNode(config);
    expect(node.sim.relay(1)).toBe(false);

    await apiOf(node).set('ext1:1.unipi.ro.01', true);

    await expect.poll(() => node.sim.relay(1)).toBe(true);
    expect(node.sim.relay(2)).toBe(false);
  });

  test('[basics/03 §2.3] a node can be stopped and started again, with its port, its files and its unit', async () => {
    const node = await platform.startNode(config, { system: 'plc' });
    const shared = '$ext.inspector.shared.note';
    await apiOf(node).set(shared, 'kept');
    await apiOf(node).set('ext1:1.unipi.ro.01', true);

    await node.stop();
    expect(await isListening(node.port)).toBe(false);

    await node.start();
    const api = apiOf(node);
    expect(await api.get(shared)).toBe('kept');
    expect(await api.get('plc:info')).toHaveProperty('hostname');
    expect(node.sim.relay(1)).toBe(true);
  });

  test('[basics/03 §2.3] two nodes in one case have their own port, directory and unit', async () => {
    const [a, b] = [await platform.startNode(config), await platform.startNode(config)];
    expect(a.port).not.toBe(b.port);
    expect(await nodeFiles(a.port)).not.toBe(await nodeFiles(b.port));

    await apiOf(b).set('ext1:1.unipi.ro.01', true);

    await expect.poll(() => b.sim.relay(1)).toBe(true);
    expect(await apiOf(a).get('ext1:1.unipi.ro.01')).toBe(false);
    expect(a.sim.relay(1)).toBe(false);
  });

  test('[basics/03 §2.3] the port of a node is none the OS gives to others', async () => {
    const { port } = await platform.startNode(config);

    expect(await givenByOs([port])).toEqual([]);
  });

  test('[basics/03 §2.3] the port of a node before its setup is none the OS gives to others', async () => {
    const { url } = await platform.startSetupNode(config, 'always');

    expect(await givenByOs([Number(new URL(url).port)])).toEqual([]);
  });
});

/** What a page does to ask for a URL; each ends when the browser is done with it. */
const ASKS = {
  fetch: '(url) => fetch(url).then(() => undefined, () => undefined)',
  image: `(url) => new Promise((done) => {
    const image = new Image();
    image.onload = image.onerror = () => done();
    image.src = url;
  })`,
  WebSocket: `(url) => new Promise((done) => {
    try {
      const ws = new WebSocket(url.replace('http:', 'ws:'));
      ws.onopen = ws.onerror = ws.onclose = () => done();
    } catch {
      done();
    }
  })`,
};

const NESTED_HEAD = `
  import { appendFileSync } from 'node:fs';
  import { createServer } from 'node:http';
  import { expect, onTestFinished } from 'vitest';
  import { makeConfig } from '../harness/define.js';
  import { isListening } from '../harness/is-listening.js';
  import { nodeFiles } from '../harness/node-files.js';
  import { gotoPlainPage } from '../harness/plain-page.js';
  import { platform, uiE2e } from '../harness/platform-ui.js';
  import { freePort } from '../harness/ws.js';
`;

/** Cases whose own checks pass. Each asks the other server for a path that names the case. */
const requestCases = (other: string): string => `
  ${NESTED_HEAD}
  const config = makeConfig({ id: 'requests', title: 'requests', description: '' });
  const ASKS = ${JSON.stringify(ASKS)};
  const ask = (page, kind, url) =>
    page.evaluate('(' + ASKS[kind] + ')(' + JSON.stringify(url) + ')');
  uiE2e(config, (test, profile) => {
    const gotoSpa = (page) => page.goto('${SPA}');
    const open = async (goto) => {
      const node = await platform.startNode(config);
      const page = await platform.openPage(node, profile);
      await goto(page);
      return { node, page };
    };
    const url = (name) => ['${other}', profile, name].join('/');
    for (const [where, goto] of [['spa', gotoSpa], ['plain', gotoPlainPage]]) {
      for (const kind of Object.keys(ASKS)) {
        test(kind + '-' + where, async () => {
          const { page } = await open(goto);
          await ask(page, kind, url(kind + '-' + where));
        });
      }
    }
    test('navigation', async () => {
      const { page } = await open(gotoSpa);
      await page.goto(url('navigation')).catch(() => undefined);
    });
    test('host-name', async () => {
      const { page } = await open(gotoPlainPage);
      await ask(page, 'fetch', 'http://cdn.invalid/' + profile + '/host-name');
    });
    test('second-openPage', async () => {
      const { node } = await open(gotoPlainPage);
      const second = await platform.openPage(node, profile);
      await gotoPlainPage(second);
      await ask(second, 'fetch', url('second-openPage'));
    });
    test('second-tab', async () => {
      const { page } = await open(gotoPlainPage);
      const second = await page.context().newPage();
      await gotoPlainPage(second);
      await ask(second, 'fetch', url('second-tab'));
    });
    // A server that redirects stands in for the node. It leads to a host that does not exist: the
    // browser follows a redirect by itself, so the guard sees the request but cannot stop it.
    test('redirect', async () => {
      const location = 'http://cdn.invalid/' + profile + '/redirect';
      const server = createServer((req, res) => res.writeHead(302, { location }).end());
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      onTestFinished(() => {
        server.closeAllConnections();
        server.close();
      });
      const node = { url: 'http://127.0.0.1:' + server.address().port };
      const page = await platform.openPage(node, profile);
      await gotoPlainPage(page);
      await ask(page, 'image', node.url + '/moved');
    });
  });
`;
const REQUEST_CASES = [
  ...Object.keys(ASKS).flatMap((kind) => [`${kind}-spa`, `${kind}-plain`]),
  'navigation',
  'host-name',
  'second-openPage',
  'second-tab',
  'redirect',
];

/**
 * Cases that end in each way. Each writes down its node, and after its end whether somebody listens
 * on the port. It looks while the port is reserved: later another test may have it.
 */
const endingCases = (log: string, portLog: string): string => `
  ${NESTED_HEAD}
  const config = makeConfig({ id: 'endings', title: 'endings', description: '' });
  uiE2e(config, (test, profile) => {
    const start = async (name) => {
      const write = (file, entry) =>
        appendFileSync(file, JSON.stringify({ name, profile, ...entry }) + '\\n');
      const port = await freePort();
      // hooks run last registered first: after the daemon has ended, before the port is released
      onTestFinished(async () => {
        write(${JSON.stringify(portLog)}, { listening: await isListening(port) });
      });
      const node = await platform.startNode(config, { port });
      // shows that the look sees an open port
      expect(await isListening(port)).toBe(true);
      write(${JSON.stringify(log)}, { dir: await nodeFiles(port) });
      return node;
    };
    const open = async (name) => {
      const page = await platform.openPage(await start(name), profile);
      await page.goto('${SPA}');
      await page.getByRole('heading', { name: 'Kapsle' }).waitFor();
    };
    test('passes', () => open('passes'));
    test('check-fails', async () => {
      await open('check-fails');
      expect('the value').toBe('another value');
    });
    test('too-slow', { timeout: 15_000 }, async () => {
      await open('too-slow');
      await new Promise(() => undefined);
    });
    test('before-a-page', async () => {
      await start('before-a-page');
      throw new Error('the own error of the case');
    });
  });
`;
const ENDING_CASES = ['passes', 'check-fails', 'too-slow', 'before-a-page'];

const reportSchema = z.looseObject({
  testResults: z.array(
    z.looseObject({
      assertionResults: z.array(
        z.looseObject({
          ancestorTitles: z.array(z.string()),
          title: z.string(),
          status: z.string(),
          failureMessages: z.array(z.string()),
        }),
      ),
    }),
  ),
});
const loggedNode = z.object({
  name: z.string(),
  profile: z.string(),
  dir: z.string(),
});
const loggedPort = z.object({ name: z.string(), profile: z.string(), listening: z.boolean() });

/** One JSON value per line. */
const parseLines = <T>(text: string, schema: z.ZodType<T>): T[] =>
  text
    .trim()
    .split('\n')
    .map((line) => schema.parse(JSON.parse(line)));

interface NestedCase {
  /** The titles of the suites around it. */
  readonly suite: string;
  readonly title: string;
  readonly status: string;
  readonly errors: readonly string[];
}

interface NestedRun {
  readonly cases: readonly NestedCase[];
  readonly nodes: readonly z.infer<typeof loggedNode>[];
  /** What each of these cases saw of its port after its end. */
  readonly ports: readonly z.infer<typeof loggedPort>[];
  /** What the other server was asked for. */
  readonly arrived: readonly string[];
  readonly failuresDir: string;
  readonly failureFiles: readonly string[];
}

/** A file of an earlier run. */
const STALE = 'stale.png';

async function runNested(ctx: E2eContext): Promise<NestedRun> {
  const arrived: string[] = [];
  const server = createServer((req, res) => {
    arrived.push(req.url ?? '');
    res.setHeader('access-control-allow-origin', '*').end('other');
  });
  server.on('upgrade', (req, socket) => {
    arrived.push(req.url ?? '');
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const other = `http://127.0.0.1:${String(address.port)}`;
    // shows that the server writes down what arrives
    await (await fetch(`${other}/control`)).text();

    const log = path.join(ctx.dir, 'nodes');
    const portLog = path.join(ctx.dir, 'ports');
    const root = await workspace(ctx.dir, {
      'tests/e2e/ui/ui01-requests.test.ts': requestCases(other),
      'tests/e2e/ui/ui02-endings.test.ts': endingCases(log, portLog),
    });
    const failuresDir = path.join(root, 'tests/e2e/ui-failures');
    await mkdir(failuresDir);
    await writeFile(path.join(failuresDir, STALE), '');
    const report = path.join(ctx.dir, 'report.json');
    const { stdout, stderr } = await tryRun(
      'npm',
      ['run', 'test:ui', '--', '--run', '--reporter=json', `--outputFile=${report}`],
      root,
    );
    const text = await readFile(report, 'utf8').catch((cause: unknown) => {
      throw new Error(`no report\n${stdout}\n${stderr}`, { cause });
    });
    const nodes = await readFile(log, 'utf8').catch((cause: unknown) => {
      throw new Error(`no case started a node\n${text}`, { cause });
    });
    const ports = await readFile(portLog, 'utf8').catch((cause: unknown) => {
      throw new Error(`no case looked at its port\n${text}`, { cause });
    });
    return {
      cases: reportSchema
        .parse(JSON.parse(text))
        .testResults.flatMap(({ assertionResults }) => assertionResults)
        .map(({ ancestorTitles, title, status, failureMessages }) => ({
          suite: ancestorTitles.join(' '),
          title,
          status,
          errors: failureMessages,
        })),
      nodes: parseLines(nodes, loggedNode),
      ports: parseLines(ports, loggedPort),
      arrived,
      failuresDir,
      failureFiles: await readdir(failuresDir),
    };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

const exists = (file: string): Promise<boolean> =>
  access(file).then(
    () => true,
    () => false,
  );

e2e({ ...config, title: `${config.title}: cases in a run of their own` }, (test) => {
  let ctx: E2eContext | undefined;
  let run: NestedRun | undefined;
  beforeAll(async () => {
    ctx = await createE2eContext();
    run = await runNested(ctx);
  }, NESTED_TIMEOUT_MS);
  afterAll(() => ctx?.dispose());

  const nested = (): NestedRun => {
    if (run === undefined) throw new Error('the cases did not run');
    return run;
  };
  const caseOf = (title: string, profile: BrowserProfile): NestedCase => {
    const found = nested().cases.filter(
      (it) => it.title === title && it.suite.includes(`(${profile})`),
    );
    const [only] = found;
    if (only === undefined || found.length > 1) {
      throw new Error(`${String(found.length)} results of ${title} in ${profile}`);
    }
    return only;
  };
  const filesOf = (title: string, profile: BrowserProfile): readonly string[] =>
    nested().failureFiles.filter((file) => file.includes(title) && file.includes(profile));

  test('[basics/03 §2.3] every case runs once per profile, and its result names the profile', () => {
    const names = nested().cases.map(({ suite, title }) => `${suite} ${title}`);
    const expected = PROFILES.flatMap((profile) => [
      ...REQUEST_CASES.map((title) => `requests (${profile}) ${title}`),
      ...ENDING_CASES.map((title) => `endings (${profile}) ${title}`),
    ]);
    expect(names.toSorted()).toEqual(expected.toSorted());
  });

  test('[basics/03 §2.3] a request to another host does not reach it', () => {
    expect(nested().arrived).toEqual(['/control']);
  });

  test('[basics/03 §2.3] a run removes the files of the run before', () => {
    expect(nested().failureFiles).not.toContain(STALE);
  });

  for (const profile of PROFILES) {
    describe(profile, () => {
      test.for(REQUEST_CASES)(
        '[basics/03 §2.3] a request to another host fails the case, with its URL: %s',
        (title) => {
          const { status, errors } = caseOf(title, profile);
          expect(status).toBe('failed');
          expect(errors.join('\n')).toContain(`/${profile}/${title}`);
        },
      );

      test.for(['check-fails', 'too-slow', 'fetch-spa', 'fetch-plain'])(
        '[basics/03 §2.3] a failed case leaves a trace and a screenshot: %s',
        async (title) => {
          const files = filesOf(title, profile);
          expect(files.map((file) => path.extname(file)).toSorted()).toEqual(['.png', '.zip']);

          const { failuresDir } = nested();
          const [png = '', zip = ''] = files.toSorted((a, b) =>
            path.extname(a).localeCompare(path.extname(b)),
          );
          const image = await readFile(path.join(failuresDir, png));
          expect(image.subarray(0, 8).toString('latin1')).toBe('\x89PNG\r\n\x1a\n');
          // the recorded actions: each case opened a page of the node
          const actions = await sh('unzip', ['-p', zip, '*.trace'], failuresDir);
          expect(actions).toContain('"method":"goto"');
        },
      );

      test('[basics/03 §2.3] a passed case leaves no files', () => {
        expect(caseOf('passes', profile).status).toBe('passed');
        expect(filesOf('passes', profile)).toEqual([]);
      });

      test('[basics/03 §2.3] a case that fails before it opens a page reports only its own error', () => {
        const { status, errors } = caseOf('before-a-page', profile);
        expect(status).toBe('failed');
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('the own error of the case');
        expect(filesOf('before-a-page', profile)).toEqual([]);
      });

      test.for(ENDING_CASES)(
        '[basics/03 §2.1] after a case the daemon is stopped, its port closed and its directory gone: %s',
        async (title) => {
          const isOfCase = (it: { name: string; profile: string }): boolean =>
            it.name === title && it.profile === profile;
          const node = nested().nodes.find(isOfCase);
          if (node === undefined) throw new Error('the case started no node');
          const port = nested().ports.find(isOfCase);
          if (port === undefined) throw new Error('the case did not look at its port');
          expect({
            port: port.listening,
            dir: await exists(node.dir),
          }).toEqual({ port: false, dir: false });
        },
      );
    });
  }
});
