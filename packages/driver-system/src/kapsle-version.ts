import { readFileSync } from 'node:fs';

function ownVersion(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  if (typeof manifest === 'object' && manifest !== null && 'version' in manifest) {
    if (typeof manifest.version === 'string') return manifest.version;
  }
  throw new Error('the package.json of driver-system has no version');
}

/** This package's own version (17 §3). */
export const kapsleVersion: string = ownVersion();
