import { chromium, devices, webkit, type Browser, type BrowserContextOptions } from 'playwright';

/** The two browsers of basics/03 §2.3. */
export type BrowserProfile = 'desktop' | 'iphone';

export const PROFILES: readonly BrowserProfile[] = ['desktop', 'iphone'];

/** What a new context of the profile is opened with. */
export function profileOptions(profile: BrowserProfile): BrowserContextOptions {
  switch (profile) {
    case 'desktop':
      return { viewport: { width: 1280, height: 800 } };
    case 'iphone':
      // the viewport of Playwright's device is smaller: it leaves out the bars of Safari
      return { ...devices['iPhone 15'], viewport: { width: 390, height: 844 } };
  }
}

/** One browser per profile for a test file; every page gets a context of its own. */
const browsers = new Map<BrowserProfile, Promise<Browser>>();

/** The browser of the profile, started by the first call. */
export function browserOf(profile: BrowserProfile): Promise<Browser> {
  const running = browsers.get(profile) ?? launch(profile);
  browsers.set(profile, running);
  return running;
}

/** Closes what {@link browserOf} started. */
export async function closeBrowsers(): Promise<void> {
  const started = await Promise.allSettled(browsers.values());
  browsers.clear();
  // one that did not start has told its caller
  const running = started.flatMap((it) => (it.status === 'fulfilled' ? [it.value] : []));
  await Promise.all(running.map((browser) => browser.close()));
}

function launch(profile: BrowserProfile): Promise<Browser> {
  switch (profile) {
    case 'desktop':
      return chromium.launch();
    case 'iphone':
      return webkit.launch();
  }
}
