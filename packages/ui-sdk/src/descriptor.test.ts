import { describe, expect, it } from 'vitest';

describe('@kapsle/ui-sdk/descriptor', () => {
  it('[34-02-03 §6.5] it imports in Node, where no browser global exists', async () => {
    expect(globalThis).not.toHaveProperty('window');
    expect(globalThis).not.toHaveProperty('document');

    await expect(import('./descriptor.js')).resolves.toBeDefined();
  });
});
