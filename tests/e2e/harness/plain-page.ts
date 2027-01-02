import type { Page } from 'playwright';

const PATH = '/plain';

/**
 * Opens a page with the origin of the node and no content security policy. Every page of the
 * Inspector has one (34-02-03 §7), so the browser answers this one itself.
 */
export async function gotoPlainPage(page: Page): Promise<void> {
  const context = page.context();
  // Chromium keeps a page that no server sent away from 127.0.0.1; WebKit has no such permission
  if (context.browser()?.browserType().name() === 'chromium') {
    await context.grantPermissions(['local-network-access']);
  }
  await page.route(`**${PATH}`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>plain</p>' }),
  );
  await page.goto(PATH);
}
