import { LOAD_DEADLINE_MS } from './load-deadline.js';
import type { StartDeps } from './start.js';

async function withDeadline<T>(url: string, loading: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${url} did not load in ${String(LOAD_DEADLINE_MS / 1000)} s`));
    }, LOAD_DEADLINE_MS);
  });
  try {
    return await Promise.race([loading, late]);
  } finally {
    clearTimeout(timer);
  }
}

function addStyles(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = url;
    link.addEventListener('load', () => {
      resolve();
    });
    link.addEventListener('error', () => {
      link.remove();
      reject(new Error(`${url} did not load`));
    });
    document.head.append(link);
  });
}

/** The files of this page, each with a deadline. */
export const browserFiles: Pick<StartDeps, 'getJson' | 'importModule' | 'loadStyles'> = {
  async getJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(LOAD_DEADLINE_MS) });
    if (!response.ok) throw new Error(`${url} answered ${String(response.status)}`);
    const body: unknown = await response.json();
    return body;
  },
  importModule: (url) => withDeadline<unknown>(url, import(/* @vite-ignore */ url)),
  loadStyles: (url) => withDeadline(url, addStyles(url)),
};
