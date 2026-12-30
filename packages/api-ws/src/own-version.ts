import { readFileSync } from 'node:fs';

function readVersion(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  if (typeof manifest === 'object' && manifest !== null && 'version' in manifest) {
    if (typeof manifest.version === 'string') return manifest.version;
  }
  throw new Error('the package.json of api-ws has no version');
}

/** This package's own version, the `kapsleVersion` of the server hello (33 §2). */
export const ownVersion: string = readVersion();
