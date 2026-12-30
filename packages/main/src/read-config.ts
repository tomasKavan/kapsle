import { readFile } from 'node:fs/promises';
import type { Issue, Value } from '@kapsle/module-sdk';
import { parse } from 'yaml';
import { z } from 'zod';
import { deepFreeze } from './deep-freeze.js';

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

// a body is plain JSON-shaped data (02 §6). Not `z.record` or `z.json`: they skip a `__proto__` key
const value = z.custom<Value>(isJson);

function isJson(data: unknown): boolean {
  if (data === null || typeof data === 'string' || typeof data === 'boolean') return true;
  if (typeof data === 'number') return Number.isFinite(data);
  if (Array.isArray(data)) return data.every(isJson);
  return z.core.util.isPlainObject(data) && Object.values(data).every(isJson);
}

const withDynamicConfig = z.object({ main: z.object({ dynamicConfig: z.literal(true) }) });

type FileContent =
  { readonly ok: true; readonly content: Value } | { readonly ok: false; readonly issue: Issue };

/**
 * Reads the static file and, with `main.dynamicConfig`, the dynamic one (02 §7 step 2).
 *
 * A missing dynamic file and an empty file read as `{}`.
 */
export function readConfig(files: ConfigFiles): Promise<ReadConfig> {
  return readConfigFiles(files);
}

/**
 * `readConfig`, with `dynamicConfig` in place of the static file's key: a reload keeps startup's.
 * A missing static file reads as `staticDefault`; without it, that is an issue.
 */
export async function readConfigFiles(
  files: ConfigFiles,
  dynamicConfig?: boolean,
  staticDefault?: Value,
): Promise<ReadConfig> {
  const file = await readContent(files.staticFile, 'static', staticDefault);
  if (!file.ok) return Object.freeze({ ok: false, issues: Object.freeze([file.issue]) });

  const wanted = dynamicConfig ?? withDynamicConfig.safeParse(file.content).success;
  const dynamic: DynamicContent = wanted ? await readDynamic(files.dynamicFile) : { state: 'off' };
  const contents = { staticContent: file.content, dynamic: Object.freeze(dynamic) };
  return Object.freeze({ ok: true, contents: Object.freeze(contents) });
}

/** A missing file reads as `{}`. */
export async function readDynamic(
  path: string,
): Promise<Exclude<DynamicContent, { readonly state: 'off' }>> {
  const file = await readContent(path, 'dynamic', Object.freeze({}));
  return file.ok
    ? { state: 'read', content: file.content }
    : { state: 'unparsable', issue: file.issue };
}

/**
 * The content of a config file; an empty one is `{}`. Throws on anything but JSON-shaped YAML, with
 * an error that may quote the text.
 */
export function parseYaml(text: string): Value {
  // `error`: throw on errors, print no warnings
  const document: unknown = parse(text, { logLevel: 'error' });
  // an empty file parses as `null`; an anchor that contains itself overflows the stack here
  return deepFreeze(value.parse(document ?? {}));
}

/** `missing` is what a file that does not exist reads as; without it, that is an issue. */
async function readContent(
  path: string,
  source: 'static' | 'dynamic',
  missing?: Value,
): Promise<FileContent> {
  try {
    return { ok: true, content: parseYaml(await readFile(path, 'utf8')) };
  } catch (error) {
    const facts = errorFacts.safeParse(error).data;
    if (facts?.code === 'ENOENT' && missing !== undefined) return { ok: true, content: missing };

    const issue: Issue = {
      path: Object.freeze([source]),
      code: 'type',
      message: Object.freeze({ en: `${path} cannot be read as YAML${describe(facts)}` }),
    };
    return { ok: false, issue: Object.freeze(issue) };
  }
}

// only fixed codes and positions: the text of an error quotes the file, which holds secrets (03 §4)
const errorFacts = z.object({
  code: z.string().optional(),
  linePos: z.array(z.object({ line: z.number(), col: z.number() })).optional(),
});

function describe(facts: z.infer<typeof errorFacts> | undefined): string {
  const start = facts?.linePos?.[0];
  const position = start && `line ${String(start.line)}, column ${String(start.col)}`;
  const known = [facts?.code, position].filter(Boolean).join(', ');
  return known && ` (${known})`;
}
