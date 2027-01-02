import { describe, expect, it } from 'vitest';

import { isViewFailure } from './is-view-failure.js';

/**
 * What Vue gives `onErrorCaptured` as `info`: the text in a development build, and the code at the
 * end of a link in a production build (`ErrorTypeStrings` of `@vue/runtime-core` 3.5).
 */
const link = (code: string): string => `https://vuejs.org/error-reference/#runtime-${code}`;

describe('isViewFailure', () => {
  it.each([
    ['setup function', '0'],
    ['render function', '1'],
  ])('[34-02-03 §11] an error of the %s ends the view', (text, code) => {
    expect([isViewFailure(text), isViewFailure(link(code))]).toEqual([true, true]);
  });

  it.each([
    ['watcher getter', '2'],
    ['watcher callback', '3'],
    ['watcher cleanup function', '4'],
    ['native event handler', '5'],
    ['component event handler', '6'],
    // these start with the code of the render function
    ['app errorHandler', '10'],
    ['ref function', '12'],
    ['mounted hook', 'm'],
    ['updated', 'u'],
    ['beforeUnmount hook', 'bum'],
    ['unmounted hook', 'um'],
  ])('[34-02-03 §5] an error of a callback does not: %s', (text, code) => {
    expect([isViewFailure(text), isViewFailure(link(code))]).toEqual([false, false]);
  });
});
