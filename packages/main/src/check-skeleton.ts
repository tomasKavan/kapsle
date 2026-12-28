import { checkValue, issueMessage, Values } from '@kapsle/module-sdk';
import type { Issue, Level, Value, ValueSchema } from '@kapsle/module-sdk';

import { deepFreeze } from './deep-freeze.js';
import type { ApiEntry, DriverEntry } from './instance-entry.js';
import type { MainConfig } from './main-config.js';
import { isMapping, type Mapping } from './mapping.js';
import type { Placement } from './placement.js';
import { ruleIssue } from './rule-issue.js';

/** Which of the two files a content comes from (02 §4). */
export type ConfigSource = 'static' | 'dynamic';

/** One file after the skeleton check. */
export interface Skeleton {
  /** The defaults for the dynamic file, whose `main:` is an issue. Not usable if `main` has one. */
  readonly main: MainConfig;
  /** The dynamic file's; 0 when it has none, and for the static file. */
  readonly revision: number;
  /** Only the entries without an issue. */
  readonly drivers: Readonly<Record<string, DriverEntry>>;
  readonly apis: Readonly<Record<string, ApiEntry>>;
  /** Every issue of the file. */
  readonly issues: readonly Issue[];
}

type Section = 'drivers' | 'apis';

const PLACEMENTS: readonly Placement[] = ['worker_thread', 'child_process'];
const LEVELS: readonly Level[] = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'];
const BOOTSTRAP_MODES: readonly NonNullable<MainConfig['bootstrap']>['enabled'][] = [
  'off',
  'auto',
  'always',
];
const RESERVED = ['main', 'bootstrap'];

// The patterns and defaults below are those of 02 §7 step 3.
const ID = '^[A-Za-z0-9_-]+$';

const entries = Values.optional(Values.record(Values.json(), { keys: { pattern: ID } }));
const StaticFile = Values.struct({
  main: Values.optional(Values.json()),
  drivers: entries,
  apis: entries,
});
const DynamicFile = Values.struct({
  revision: Values.optional(Values.uint32()),
  drivers: entries,
  apis: entries,
});

const head = {
  type: Values.string(),
  run: Values.string({ enumValues: PLACEMENTS, default: 'worker_thread' }),
};
const DriverHead = Values.struct(head);
const ApiHead = Values.struct({
  ...head,
  drivers: Values.optional(
    Values.array(Values.string({ pattern: '^([A-Za-z0-9_-]+|\\*)$' })), // '*' is every driver
  ),
});

const LoggingConfig = Values.struct({
  level: Values.string({ enumValues: LEVELS, default: 'info' }),
  file: Values.optional(Values.string()),
  pretty: Values.bool({ default: false }),
});

const MainValue = Values.struct({
  logging: Values.optional(LoggingConfig),
  dynamicConfig: Values.bool({ default: false }),
  keepRevisions: Values.uint16({ min: 1, default: 20 }),
  plugins: Values.struct(
    {
      registry: Values.string({ default: 'https://registry.npmjs.org' }), // 04 §9.3
      locked: Values.bool({ default: false }),
      packages: Values.optional(Values.record(Values.string())),
    },
    { default: {} },
  ),
  bootstrap: Values.optional(
    Values.struct({ enabled: Values.string({ enumValues: BOOTSTRAP_MODES, default: 'off' }) }),
  ),
});

/** Narrows a string its schema has already limited to `allowed`. */
function oneOf<T extends string>(allowed: readonly T[], value: string): T {
  const found = allowed.find((candidate) => candidate === value);
  if (found === undefined) throw new Error(`not one of ${allowed.join(', ')}: ${value}`);
  return found;
}

function check(schema: ValueSchema, value: Value, at: Issue['path']): Issue[] {
  return checkValue(schema, value, { limits: 'binding' }).map((issue) => ({
    ...issue,
    path: [...at, ...issue.path],
  }));
}

const DEFAULT_MAIN: MainConfig = decodeMain({}, undefined);

function decodeMain(main: Value, bootstrapBody: Mapping | undefined): MainConfig {
  const { logging, dynamicConfig, keepRevisions, plugins, bootstrap } =
    MainValue.codec.decode(main);
  const { registry, locked, packages } = plugins;
  return {
    ...(logging === undefined
      ? {}
      : {
          logging: {
            level: oneOf(LEVELS, logging.level),
            pretty: logging.pretty,
            ...(logging.file === undefined ? {} : { file: logging.file }),
          },
        }),
    dynamicConfig,
    keepRevisions,
    plugins: { registry, locked, ...(packages === undefined ? {} : { packages }) },
    ...(bootstrap === undefined
      ? {}
      : {
          bootstrap: {
            enabled: oneOf(BOOTSTRAP_MODES, bootstrap.enabled),
            body: bootstrapBody ?? {},
          },
        }),
  };
}

/** `main:` of the static file; `bootstrap` splits into `enabled` and api-bootstrap's body. */
function checkMain(main: Value): { readonly main: MainConfig; readonly issues: Issue[] } {
  let checked = main;
  let body: Mapping | undefined;
  if (isMapping(main) && isMapping(main['bootstrap'])) {
    const { enabled, ...rest } = main['bootstrap'];
    body = rest;
    checked = { ...main, bootstrap: enabled === undefined ? {} : { enabled } };
  }
  const issues = check(MainValue.schema, checked, ['main']);
  const plugins = isMapping(checked) ? checked['plugins'] : undefined;
  if (isMapping(plugins) && plugins['packages'] !== undefined && plugins['locked'] !== true) {
    issues.push(
      ruleIssue(
        ['main', 'plugins', 'packages'],
        'packages-need-lock',
        '`packages` needs `locked: true`',
      ),
    );
  }
  return { main: issues.length === 0 ? decodeMain(checked, body) : DEFAULT_MAIN, issues };
}

/** Whether a head owns `name`; every other member of an entry is the module's body. */
function isMember(schema: ValueSchema, name: string): boolean {
  return schema.type === 'struct' && Object.hasOwn(schema.fields, name);
}

function headOf(schema: ValueSchema, entry: Mapping): Mapping {
  return Object.fromEntries(Object.entries(entry).filter(([name]) => isMember(schema, name)));
}

/** The head of one entry, and the reserved names; the body is not looked at. */
function checkEntry(section: Section, id: string, entry: Value, source: ConfigSource): Issue[] {
  const at = [section, id];
  const schema = section === 'apis' ? ApiHead.schema : DriverHead.schema;
  const issues = check(schema, isMapping(entry) ? headOf(schema, entry) : entry, at);
  if (RESERVED.includes(id) || (source === 'dynamic' && id === 'kv')) {
    issues.push(ruleIssue(at, 'reserved-id', `The id \`${id}\` is reserved`));
  }
  if (!isMapping(entry)) return issues;
  const { type, path } = entry;
  if (typeof type === 'string' && RESERVED.includes(type)) {
    issues.push(ruleIssue([...at, 'type'], 'reserved-type', `The type \`${type}\` is reserved`));
  }
  // The two `kv-store` rules (02 §5): a module's `rules` never sees its id.
  if (section === 'drivers') {
    if (id === 'kv' && source === 'static' && typeof type === 'string' && type !== 'kv-store') {
      issues.push({ path: [...at, 'type'], code: 'enum', message: issueMessage({ code: 'enum' }) });
    }
    if (id !== 'kv' && type === 'kv-store' && path === undefined) {
      const code = 'required';
      issues.push({ path: [...at, 'path'], code, message: issueMessage({ code }) });
    }
  }
  return issues;
}

/** An entry as `main`'s head and the module's body (02 §7 step 3). */
export function splitEntry(
  section: Section,
  entry: Mapping,
): { readonly head: Mapping; readonly body: Mapping } {
  const schema = section === 'apis' ? ApiHead.schema : DriverHead.schema;
  const body = Object.entries(entry).filter(([name]) => !isMember(schema, name));
  return { head: headOf(schema, entry), body: Object.fromEntries(body) };
}

/** The decoded `run` has its default, so only the head as written tells (02 §9). */
function leftOutMark(head: Mapping): Pick<DriverEntry, 'runLeftOut'> {
  return head['run'] === undefined ? { runLeftOut: true } : {};
}

/** An entry that has passed `checkEntry`. */
function toDriverEntry(entry: Mapping): DriverEntry {
  const { head, body } = splitEntry('drivers', entry);
  const { type, run } = DriverHead.codec.decode(head);
  return { type, run: oneOf(PLACEMENTS, run), ...leftOutMark(head), body };
}

/** An entry that has passed `checkEntry`. */
function toApiEntry(entry: Mapping): ApiEntry {
  const { head, body } = splitEntry('apis', entry);
  const { type, run, drivers } = ApiHead.codec.decode(head);
  const placement = { run: oneOf(PLACEMENTS, run), ...leftOutMark(head) };
  return { type, ...placement, drivers: drivers ?? [], body };
}

function checkSection<E>(
  section: Section,
  map: Value | undefined,
  source: ConfigSource,
  toEntry: (entry: Mapping) => E,
  topIssues: readonly Issue[],
): { readonly entries: Record<string, E>; readonly issues: Issue[] } {
  const issues: Issue[] = [];
  const accepted: [string, E][] = [];
  for (const [id, entry] of isMapping(map) ? Object.entries(map) : []) {
    const found = checkEntry(section, id, entry, source);
    issues.push(...found);
    const badId = topIssues.some(({ path }) => path[0] === section && path[1] === id);
    if (found.length === 0 && !badId && isMapping(entry)) accepted.push([id, toEntry(entry)]);
  }
  return { entries: Object.fromEntries(accepted), issues };
}

/**
 * Checks what is `main`'s in one file: the top level, `main:` and the head of every entry
 * (02 §7 step 3), and the two `kv-store` rules (02 §5, §7 step 4).
 *
 * Paths start at `['drivers' | 'apis', id]` or `['main', …]`; `[source]` when the file is no
 * mapping. Codes are those of 06 §5, and:
 * - `rule` `reserved-id`: id `main` or `bootstrap`, path `[section, id]`; also `kv` in the
 *   dynamic file
 * - `rule` `reserved-type`: the same two as `type`, path `[section, id, 'type']`
 * - `rule` `packages-need-lock`: path `['main', 'plugins', 'packages']` (04 §9.5)
 * - `enum`: `kv` of a type other than `kv-store`, path `['drivers', 'kv', 'type']`
 * - `required`: `kv-store` under another id without `path`, path `['drivers', id, 'path']`
 */
export function checkSkeleton(content: Value, source: ConfigSource): Skeleton {
  const file = isMapping(content) ? content : {};
  const top = check(
    source === 'static' ? StaticFile.schema : DynamicFile.schema,
    content,
    isMapping(content) ? [] : [source],
  );
  const main =
    source === 'static' && file['main'] !== undefined
      ? checkMain(file['main'])
      : { main: DEFAULT_MAIN, issues: [] };
  const drivers = checkSection('drivers', file['drivers'], source, toDriverEntry, top);
  const apis = checkSection('apis', file['apis'], source, toApiEntry, top);
  const revision =
    source === 'dynamic' && !top.some(({ path }) => path[0] === 'revision')
      ? file['revision']
      : undefined;

  return deepFreeze({
    main: main.main,
    revision: typeof revision === 'number' ? revision : 0,
    drivers: drivers.entries,
    apis: apis.entries,
    issues: [...top, ...main.issues, ...drivers.issues, ...apis.issues],
  });
}
