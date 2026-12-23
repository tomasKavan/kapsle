import { readFile } from 'node:fs/promises';
import type { Issue, Value } from '@kapsle/module-sdk';
import { parse } from 'yaml';
import { z } from 'zod';

/** The paths of the two config files (02 §4). */
export interface ConfigFiles {
  readonly staticFile: string;
  readonly dynamicFile: string;
}

/** What the dynamic file gave. */
export type DynamicContent =
  /** `main.dynamicConfig` is not `true`: the file is not read. */
  | { readonly state: 'off' }
  | { readonly state: 'read'; readonly content: Value }
  /** Path `['dynamic']`, code `type`. */
  | { readonly state: 'unparsable'; readonly issue: Issue };

/** The parsed YAML of the config files, not checked yet. */
export interface ConfigContents {
  readonly staticContent: Value;
  readonly dynamic: DynamicContent;
}

/** `ok: false` when the static file cannot be read or parsed: path `['static']`, code `type`. */
export type ReadConfig =
  | { readonly ok: true; readonly contents: ConfigContents }
  | { readonly ok: false; readonly issues: readonly Issue[] };

// a body is plain JSON-shaped data (02 §6); `readonly()` freezes each level
const value: z.ZodType<Value> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(value).readonly(),
    z.record(z.string(), value).readonly(),
  ]),
);

const withDynamicConfig = z.object({ main: z.object({ dynamicConfig: z.literal(true) }) });

type FileContent =
  { readonly ok: true; readonly content: Value } | { readonly ok: false; readonly issue: Issue };

/**
 * Reads the static file and, with `main.dynamicConfig`, the dynamic one (02 §7 step 2).
 *
 * A missing dynamic file and an empty file read as `{}`.
 */
export async function readConfig(files: ConfigFiles): Promise<ReadConfig> {
  const file = await readContent(files.staticFile, 'static');
  if (!file.ok) return Object.freeze({ ok: false, issues: Object.freeze([file.issue]) });

  const dynamic: DynamicContent = withDynamicConfig.safeParse(file.content).success
    ? await readDynamic(files.dynamicFile)
    : { state: 'off' };
  const contents = { staticContent: file.content, dynamic: Object.freeze(dynamic) };
  return Object.freeze({ ok: true, contents: Object.freeze(contents) });
}

async function readDynamic(path: string): Promise<DynamicContent> {
  const file = await readContent(path, 'dynamic', {});
  return file.ok
    ? { state: 'read', content: file.content }
    : { state: 'unparsable', issue: file.issue };
}

/** `missing` is what a file that does not exist reads as; without it, that is an issue. */
async function readContent(
  path: string,
  source: 'static' | 'dynamic',
  missing?: Value,
): Promise<FileContent> {
  try {
    // `error`: throw on errors, print no warnings
    const document: unknown = parse(await readFile(path, 'utf8'), { logLevel: 'error' });
    // an empty file parses as `null`; an anchor that contains itself overflows the stack here
    return { ok: true, content: value.parse(document ?? {}) };
  } catch (error) {
    const absent = error instanceof Error && 'code' in error && error.code === 'ENOENT';
    if (absent && missing !== undefined) return { ok: true, content: missing };

    const issue: Issue = {
      path: Object.freeze([source]),
      code: 'type',
      message: Object.freeze({ en: `${path} cannot be read as YAML: ${String(error)}` }),
    };
    return { ok: false, issue: Object.freeze(issue) };
  }
}
