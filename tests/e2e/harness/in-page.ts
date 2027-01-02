/** What a browser test reads of a page that has no role or label: colours, places and errors. */
import { runInThisContext } from 'node:vm';

import type { Locator, Page } from 'playwright';
import { z } from 'zod';

const pageFunction = z.custom<(target: unknown) => unknown>((it) => typeof it === 'function');
/**
 * Playwright hands the element to a function, but not to a text. The scripts are text: this project
 * has no types of the DOM.
 */
export const inPage = (script: string): ((target: unknown) => unknown) =>
  pageFunction.parse(runInThisContext(script));

/** A colour as the screen shows it on `bg`: red, green and blue, 0–255. */
const PAINTED = `(color) => {
  const probe = document.createElement('i');
  document.body.append(probe);
  const context = document.createElement('canvas').getContext('2d');
  for (const layer of ['var(--ui-bg)', color]) {
    probe.style.color = layer;
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
  }
  probe.remove();
  return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
}`;

export const styleOf = async (element: Locator, property: string): Promise<string> =>
  z.string().parse(await element.evaluate(inPage(`(el) => getComputedStyle(el).${property}`)));
export const painted = async (page: Page, color: string): Promise<readonly number[]> =>
  z.array(z.number()).parse(await page.evaluate(inPage(PAINTED), color));

/** The same colour but for the rounding of a browser. */
export const isNear = (a: readonly number[], b: readonly number[]): boolean =>
  a.every((channel, i) => Math.abs(channel - (b[i] ?? Number.NaN)) <= 2);

/** Whether the text of an element has this colour now. */
export const hasColor = async (page: Page, element: Locator, color: string): Promise<boolean> =>
  isNear(await painted(page, await styleOf(element, 'color')), await painted(page, color));

/** What the page reports from now on: exceptions and errors in the console. */
export function errorsOf(page: Page): readonly string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

/** Opens a path and waits for what it shows. A view that fails to render ends the case at once. */
export async function gotoView(page: Page, path: string, first: Locator): Promise<void> {
  const failed = new Promise<never>((_resolve, reject) => {
    page.on('console', (message) => {
      if (message.type() === 'error') reject(new Error(`the page reports: ${message.text()}`));
    });
  });
  // one that comes after the view is there is for the case to read
  failed.catch(() => undefined);
  await page.goto(path);
  await Promise.race([first.waitFor(), failed]);
}

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export async function boxOf(element: Locator): Promise<Box> {
  const box = await element.boundingBox();
  if (box === null) throw new Error(`not visible: ${String(element)}`);
  const { x, y, width, height } = box;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}
