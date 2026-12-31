import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { onTestFinished } from 'vitest';

import { sh } from './shell.js';

export interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly scripts?: Readonly<Record<string, string>>;
}

/** Path in the package → content. */
type Files = Readonly<Record<string, string>>;

/** Packs a package into the file `to`; without `files` it is only its manifest. */
export async function pack(
  dir: string,
  manifest: Manifest,
  to: string,
  files: Files = { 'package.json': JSON.stringify(manifest) },
): Promise<void> {
  const work = await mkdtemp(path.join(dir, 'pack-'));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(work, 'package', name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  await sh('tar', ['-czf', to, '-C', work, 'package'], work);
}

/** The `integrity` npm computes for a tarball. */
export const integrityOf = (bytes: Uint8Array): string =>
  `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

interface Published {
  readonly manifest: Manifest;
  readonly bytes: Buffer;
  readonly publisher?: string;
}

/** A running registry. */
export interface NpmRegistry {
  readonly url: string;
  /** Requests so far. */
  readonly asked: number;
  /** Connections open now. */
  readonly open: number;
  /** The last version published is `latest`. Without `files` the package is only its manifest. */
  publish(manifest: Manifest, publisher?: string, files?: Files): Promise<void>;
  /** Once a tarball of `name` was fetched, its metadata is answered with 403. */
  refuseAfterTarball(name: string): void;
  /** From now on requests get no answer. */
  silence(): void;
}

/** Starts an npm registry on localhost; it stops when the test ends. */
export async function startRegistry(dir: string): Promise<NpmRegistry> {
  /** By name, then by version. The last one published is `latest`. */
  const known = new Map<string, Map<string, Published>>();
  const refusing = new Set<string>();
  const refused = new Set<string>();
  let silent = false;
  let asked = 0;
  let open = 0;

  const describeVersion = ({ manifest, bytes, publisher }: Published) => ({
    ...manifest,
    dist: {
      tarball: `${registry.url}/tarballs/${encodeURIComponent(manifest.name)}/${manifest.version}`,
      integrity: integrityOf(bytes),
    },
    ...(publisher === undefined ? {} : { _npmUser: { name: publisher, email: 'a@acme.test' } }),
  });

  const server = createServer((request, response) => {
    asked += 1;
    if (silent) return;
    const url = decodeURIComponent((request.url ?? '/').slice(1));
    const tarball = /^tarballs\/(?<name>.+)\/(?<version>[^/]+)$/.exec(url)?.groups;
    const name = tarball?.['name'] ?? url;
    const versions = known.get(name);
    if (tarball !== undefined) {
      const found = versions?.get(tarball['version'] ?? '');
      if (found === undefined) {
        response.writeHead(404).end('{"error":"unknown"}');
        return;
      }
      if (refusing.has(name)) refused.add(name);
      response.end(found.bytes);
      return;
    }
    if (versions === undefined || refused.has(name)) {
      response.writeHead(versions === undefined ? 404 : 403).end('{"error":"refused"}');
      return;
    }
    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({
        name,
        'dist-tags': { latest: [...versions.keys()].at(-1) },
        versions: Object.fromEntries(
          [...versions].map(([version, published]) => [version, describeVersion(published)]),
        ),
      }),
    );
  });
  server.on('connection', (socket) => {
    open += 1;
    socket.once('close', () => (open -= 1));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  onTestFinished(async () => {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
  });
  const address: AddressInfo | string | null = server.address();
  if (address === null || typeof address === 'string') throw new Error('no TCP address');

  const registry: NpmRegistry = {
    url: `http://127.0.0.1:${String(address.port)}`,
    async publish(manifest, publisher, files) {
      const file = path.join(await mkdtemp(path.join(dir, 'published-')), 'package.tgz');
      await pack(dir, manifest, file, files);
      const bytes = await readFile(file);
      const versions = known.get(manifest.name) ?? new Map<string, Published>();
      known.set(manifest.name, versions);
      // Published again, it is the last one.
      versions.delete(manifest.version);
      versions.set(manifest.version, {
        manifest,
        bytes,
        ...(publisher === undefined ? {} : { publisher }),
      });
    },
    refuseAfterTarball: (name) => {
      refusing.add(name);
    },
    silence: () => {
      silent = true;
    },
    get asked() {
      return asked;
    },
    get open() {
      return open;
    },
  };
  return registry;
}
