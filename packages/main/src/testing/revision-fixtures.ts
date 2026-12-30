/** The files of 03 §5.1 in a temp state directory, written and read by the cases themselves. */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Value } from '@kapsle/module-sdk';
import { parse } from 'yaml';
import { z } from 'zod';

export interface StateFiles {
  readonly dynamic: string;
  readonly secrets: string;
  readonly revisions: string;
  revision(number: number): string;
  /** JSON is YAML. */
  writeDynamic(content: Value): Promise<void>;
  writeSecrets(secrets: Value): Promise<void>;
  writeRevision(number: number, content: Value): Promise<void>;
  readDynamic(): Promise<Value>;
  readSecrets(): Promise<Readonly<Record<string, { owner: string; value: string }>>>;
  readRevision(number: number): Promise<Value>;
  /** The names in `config/revisions/`, sorted; none without the directory. */
  revisionNames(): Promise<string[]>;
}

const secretsFile = z.record(z.string(), z.strictObject({ owner: z.string(), value: z.string() }));

export const revisionName = (number: number): string => `${String(number).padStart(6, '0')}.yaml`;

export function stateFiles(stateDir: string): StateFiles {
  const dynamic = join(stateDir, 'config.dynamic.yaml');
  const secrets = join(stateDir, 'config.secrets.yaml');
  const revisions = join(stateDir, 'config', 'revisions');
  const revision = (number: number): string => join(revisions, revisionName(number));
  const read = async (path: string): Promise<Value> =>
    z.json().parse(parse(await readFile(path, 'utf8')));

  return {
    dynamic,
    secrets,
    revisions,
    revision,
    writeDynamic: (content) => writeFile(dynamic, JSON.stringify(content)),
    writeSecrets: (content) => writeFile(secrets, JSON.stringify(content), { mode: 0o600 }),
    async writeRevision(number, content) {
      await mkdir(revisions, { recursive: true });
      await writeFile(revision(number), JSON.stringify(content));
    },
    readDynamic: () => read(dynamic),
    readSecrets: async () => secretsFile.parse(await read(secrets)),
    readRevision: (number) => read(revision(number)),
    async revisionNames() {
      try {
        return (await readdir(revisions)).sort();
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
        throw error;
      }
    },
  };
}
