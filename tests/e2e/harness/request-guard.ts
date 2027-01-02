/** Keeps the pages of one browser context on their node (basics/03 §2.3). */
import type { BrowserContext, Frame } from 'playwright';

/** These name no host. */
const LOCAL_PROTOCOLS = new Set(['about:', 'blob:', 'data:']);

/** A path the guard answers itself, so the node never sees it. */
const SETTLE_PATH = '/__request-guard';
const SETTLE_DEADLINE_MS = 5_000;

const REPORT = '__reportBlocked';
/**
 * A request the policy of the page stops is no request for Playwright in some cases: `fetch` in
 * both browsers, an image in WebKit. It is text because this project has no types of the DOM.
 */
const REPORT_BLOCKED = `
  addEventListener('securitypolicyviolation', (event) => {
    void globalThis.${REPORT}(event.blockedURI);
  }, true);
`;
/** What was asked for before is known to the guard once its own request was answered. */
const SETTLE = `
  new Promise((resolve) => setTimeout(resolve, 0))
    .then(() => fetch('${SETTLE_PATH}'))
    .then(() => undefined, () => undefined)
`;

export interface RequestGuard {
  /** The URLs the pages asked for so far that are not of the node. */
  foreign(): readonly string[];
  /** Waits until what the pages asked for before this call is in {@link foreign}. */
  settle(): Promise<void>;
}

/**
 * Stops and records each request and WebSocket of the context that does not go to the node. Call it
 * before the context has a page.
 *
 * @param nodeUrls each address of the node, as `http://127.0.0.1:8401`
 */
export async function guardRequests(
  context: BrowserContext,
  nodeUrls: readonly string[],
): Promise<RequestGuard> {
  const hosts = new Set(nodeUrls.map((url) => new URL(url).host));
  const found = new Set<string>();
  const isForeign = (url: URL): boolean =>
    !LOCAL_PROTOCOLS.has(url.protocol) && !hosts.has(url.host);
  const check = (url: string): boolean => {
    // the policy also reports words, as `inline` for a script: that is no request
    if (!URL.canParse(url) || !isForeign(new URL(url))) return false;
    found.add(url);
    return true;
  };

  await context.exposeBinding(REPORT, (_source, blocked: unknown) => {
    check(String(blocked));
  });
  await context.addInitScript({ content: REPORT_BLOCKED });
  // also what `route` does not see: where a redirect leads, and what a route of the test answers
  context.on('request', (request) => {
    check(request.url());
  });
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (check(url)) await route.abort();
    else if (new URL(url).pathname === SETTLE_PATH) await route.fulfill({ status: 204 });
    else await route.continue();
  });
  await context.routeWebSocket(isForeign, async (socket) => {
    check(socket.url());
    await socket.close();
  });

  return {
    foreign: () => [...found],
    settle: async () => {
      const frames = context.pages().flatMap((page) => page.frames());
      await Promise.all(frames.map(settleFrame));
    },
  };
}

/** A frame that is gone, or that is too busy to answer, has nothing more to tell. */
async function settleFrame(frame: Frame): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, SETTLE_DEADLINE_MS);
  });
  const settled = frame.evaluate(SETTLE).then(
    () => undefined,
    () => undefined,
  );
  await Promise.race([settled, deadline]);
  clearTimeout(timer);
}
