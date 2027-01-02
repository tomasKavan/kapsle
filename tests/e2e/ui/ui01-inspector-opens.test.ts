import { expect } from 'vitest';

import { makeConfig } from '../harness/define.js';
import { platform, uiE2e } from '../harness/platform-ui.js';

const config = makeConfig({
  id: 'inspector-opens',
  title: 'the Inspector opens',
  description: 'A node with `inspector` and one driver over a simulated unit with relays',
});

uiE2e(config, (test, profile) => {
  test('[34 §2] `/` lands on `/ui/` and the SPA mounts', async () => {
    const node = await platform.startNode(config);
    const page = await platform.openPage(node, profile);

    await page.goto('/');

    // only the running SPA draws it; this waits until it is visible
    await page.getByRole('heading', { name: 'Kapsle' }).waitFor();
    expect(page.url()).toBe(`${node.url}/ui/`);
  });
});
