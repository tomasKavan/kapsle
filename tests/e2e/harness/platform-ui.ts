import type { Page } from 'playwright';
import { afterAll, TestRunner } from 'vitest';

import { openPage, type PageTarget } from './browser-case.js';
import { closeBrowsers, PROFILES, type BrowserProfile } from './browser-profile.js';
import { e2e, type E2eConfig, type E2eTest } from './define.js';
import {
  startNode,
  startSetupNode,
  type SetupNode,
  type UiNode,
  type UiNodeOptions,
} from './ui-node.js';

/** What a browser test works with (basics/03 §2.3). Call all of it inside a test. */
export interface UiPlatform {
  /** A real daemon over a simulated unit; see {@link startNode}. */
  startNode(config: E2eConfig, options?: UiNodeOptions): Promise<UiNode>;
  /** A real daemon without a ws api; see {@link startSetupNode}. */
  startSetupNode(config: E2eConfig, enabled: 'auto' | 'always'): Promise<SetupNode>;
  /**
   * An empty page in a browser session of its own; `page.goto('/ui/')` opens that path of the node.
   * The case fails when the page, or one it opens, asks for anything but the node. A failed case
   * leaves a trace and a screenshot in `tests/e2e/ui-failures/`.
   */
  openPage(node: PageTarget, profile: BrowserProfile): Promise<Page>;
}

export const platform: UiPlatform = {
  startNode,
  startSetupNode,
  openPage: (node, profile) => {
    const task = TestRunner.getCurrentTest();
    if (task === undefined) throw new Error('openPage works only inside a test');
    return openPage(task, node, profile);
  },
};

/** As {@link e2e}, once per profile: `body` declares the tests with the `test` and the profile it gets. */
export function uiE2e(
  config: E2eConfig,
  body: (test: E2eTest, profile: BrowserProfile) => void,
): void {
  for (const profile of PROFILES) {
    e2e({ ...config, title: `${config.title} (${profile})` }, (test) => {
      afterAll(closeBrowsers);
      body(test, profile);
    });
  }
}
