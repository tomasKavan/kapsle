/** The pages of one test: what they may ask for, and what they leave when it fails (basics/03 §2.3). */
import { mkdir } from 'node:fs/promises';

import type { BrowserContext, Page } from 'playwright';
import { onTestFinished, type TestContext } from 'vitest';

import { browserOf, profileOptions, type BrowserProfile } from './browser-profile.js';
import { FAILURES_DIR, failureFile } from './failure-files.js';
import { guardRequests, type RequestGuard } from './request-guard.js';

/** Our own choice: shorter than a test may take, so that the error names the element. */
const ACTION_TIMEOUT_MS = 15_000;
const SCREENSHOT_TIMEOUT_MS = 10_000;

/** The node a page may ask. */
export interface PageTarget {
  /** Where a path like `/ui/` is opened. As `http://127.0.0.1:8401`. */
  readonly url: string;
  /** More addresses of the same node. */
  readonly otherUrls?: readonly string[];
}

interface Opened {
  readonly context: BrowserContext;
  readonly guard: RequestGuard;
}

/** What each running test opened. */
const openedBy = new WeakMap<TestContext['task'], Opened[]>();

/** @param task the test that runs */
export async function openPage(
  task: TestContext['task'],
  node: PageTarget,
  profile: BrowserProfile,
): Promise<Page> {
  const browser = await browserOf(profile);
  const context = await browser.newContext({
    ...profileOptions(profile),
    baseURL: node.url,
    // the guard does not see the requests of a service worker
    serviceWorkers: 'block',
  });
  let opened = openedBy.get(task);
  if (opened === undefined) {
    opened = [];
    openedBy.set(task, opened);
    const all = opened;
    onTestFinished(() => endCase(task, all));
  }
  const guard = await guardRequests(context, [node.url, ...(node.otherUrls ?? [])]);
  opened.push({ context, guard });
  context.setDefaultTimeout(ACTION_TIMEOUT_MS);
  await context.tracing.start({ screenshots: true, snapshots: true });
  return context.newPage();
}

async function endCase(task: TestContext['task'], opened: readonly Opened[]): Promise<void> {
  const errors: unknown[] = [];
  await Promise.all(opened.map(({ guard }) => guard.settle()));
  const foreign = [...new Set(opened.flatMap(({ guard }) => guard.foreign()))];
  if (foreign.length > 0) {
    errors.push(new Error(`a page asked for more than its node:\n${foreign.join('\n')}`));
  }
  if (errors.length > 0 || task.result?.state === 'fail') {
    errors.push(...(await saveFailure(task, opened)));
  }
  for (const { context } of opened) {
    // a request that still waits for its route is no error
    await context.unrouteAll({ behavior: 'ignoreErrors' });
    await context.close();
  }
  if (errors.length > 1) throw new AggregateError(errors, errors.map(String).join('\n'));
  if (errors.length === 1) throw errors[0];
}

/** A trace per context and a screenshot per open page. @returns what could not be saved */
async function saveFailure(
  task: TestContext['task'],
  opened: readonly Opened[],
): Promise<readonly unknown[]> {
  const file = failureFile(task.file.filepath, task.fullTestName);
  const numbered = (i: number, extension: string): string =>
    `${file}${i === 0 ? '' : `-${String(i + 1)}`}.${extension}`;
  await mkdir(FAILURES_DIR, { recursive: true });

  const pages = opened.flatMap(({ context }) => context.pages());
  // before the traces end, so that they hold the screenshots too
  const screenshots = await Promise.allSettled(
    pages.map((page, i) =>
      page.screenshot({ path: numbered(i, 'png'), timeout: SCREENSHOT_TIMEOUT_MS }),
    ),
  );
  const traces = await Promise.allSettled(
    opened.map(({ context }, i) => context.tracing.stop({ path: numbered(i, 'zip') })),
  );
  return [...screenshots, ...traces].flatMap((it): unknown[] =>
    it.status === 'rejected' ? [it.reason] : [],
  );
}
