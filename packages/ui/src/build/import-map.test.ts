import { describe, expect, it } from 'vitest';

import { importMapText, inlineScriptHash } from './import-map.js';

describe('importMapText', () => {
  it('[34-02-03 §6.2] it is the JSON of an import map with the given URLs', () => {
    const urls = {
      vue: '/ui/assets/vue-Ab12Cd34.js',
      '@nuxt/ui': '/ui/assets/nuxt-ui-Ef56Gh78.js',
    };

    expect(JSON.parse(importMapText(urls))).toEqual({ imports: urls });
  });
});

describe('inlineScriptHash', () => {
  // the first one is the example of CSP Level 3, "Usage of hashes"
  it.each([
    ["alert('Hello, world.');", 'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='],
    ['', 'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='],
  ])('[34-02-03 §6.2] the hash of %j is its SHA-256 in base64', (text, hash) => {
    expect(inlineScriptHash(text)).toBe(hash);
  });

  it('[34-02-03 §6.2] it is of the exact text: white space counts, and text is UTF-8', () => {
    expect(inlineScriptHash(" alert('Hello, world.');\n")).not.toBe(
      inlineScriptHash("alert('Hello, world.');"),
    );
    expect(inlineScriptHash('č')).toBe('sha256-ORpw3h/e6UoLvVH3sRp3EsQ1sNPHTOXq3VG6kboAa/U=');
  });
});
