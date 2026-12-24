import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { checkSkeleton } from './check-skeleton.js';
import { mergeConfig } from './merge-config.js';
import { readConfig } from './read-config.js';
import {
  accepted,
  causes,
  contentsOf,
  createConfigDir,
  fixture,
  type ConfigDir,
} from './testing/config-fixtures.js';

let dir: ConfigDir;
beforeEach(async () => {
  dir = await createConfigDir();
});
afterEach(() => dir.remove());

describe('readConfig', () => {
  it('[02 §10.4] a static file that does not parse is fatal', async () => {
    const read = await readConfig({
      staticFile: fixture('invalid-yaml.yaml'),
      dynamicFile: dir.files.dynamicFile,
    });

    expect(read.ok).toBe(false);
    expect(causes(read.ok ? [] : read.issues)).toEqual([{ path: ['static'], code: 'type' }]);
  });

  it('[02 §7] a missing dynamic file is an empty one', async () => {
    await dir.writeStatic('main: { dynamicConfig: true }\n');

    const contents = await contentsOf(dir.files);

    expect(contents.dynamic).toEqual({ state: 'read', content: {} });
  });

  it.each([
    ['absent', 'drivers: {}\n'],
    ['false', 'main: { dynamicConfig: false }\ndrivers: {}\n'],
  ])('[02 §7] with dynamicConfig %s the static file is read alone', async (_, text) => {
    await dir.writeStatic(text);
    await dir.writeDynamic('drivers:\n  PLC: { type: onboard }\n');

    const contents = await contentsOf(dir.files);

    expect(contents.dynamic).toEqual({ state: 'off' });
    expect(contents.staticContent).toMatchObject({ drivers: {} });
  });
});

// `__proto__` matches the id pattern and is a key like any other. The cases look at own keys,
// as `toEqual` is no help with this one.
describe('readConfig: a __proto__ key', () => {
  const read = async (text: string) => {
    await dir.writeStatic(text);
    return contentsOf(dir.files);
  };

  it('[02 §7] a __proto__ id is an entry of drivers and of apis', async () => {
    const contents = await read(
      'drivers:\n  __proto__: { type: t }\napis:\n  __proto__: { type: t }\n',
    );

    const merged = accepted(mergeConfig(contents));

    expect(Object.keys(merged.drivers).sort()).toEqual(['__proto__', 'kv']);
    expect(Object.keys(merged.apis)).toEqual(['__proto__']);
  });

  it('[02 §7] a __proto__ member stays in the body, at any depth', async () => {
    const contents = await read(
      'drivers:\n  d: { type: t, __proto__: 1, deep: { __proto__: 2 } }\n',
    );

    const body = checkSkeleton(contents.staticContent, 'static').drivers['d']?.body ?? {};

    expect(Object.keys(body).sort()).toEqual(['__proto__', 'deep']);
    expect(Object.getOwnPropertyDescriptor(body, '__proto__')?.value).toBe(1);
    expect(Object.entries(body['deep'] ?? {})).toEqual([['__proto__', 2]]);
  });

  it.each([
    ['at the top level', '__proto__: 1\n', ['__proto__']],
    ['under main', 'main: { __proto__: 1 }\n', ['main', '__proto__']],
  ])('[02 §7] a __proto__ key %s is an unknown field', async (_, text, path) => {
    const contents = await read(text);

    const skeleton = checkSkeleton(contents.staticContent, 'static');

    expect(causes(skeleton.issues)).toEqual([{ path, code: 'unknown-field' }]);
  });
});

// Parse errors of a YAML library quote the file, and the file may hold a secret in plain text.
// The whole issue is searched, so no language of the message and no param may carry it.
describe('readConfig: a secret in a file that does not parse', () => {
  const cases = [
    {
      name: 'a flow map left open',
      text: 'apis:\n  mqtt: { type: mqtt, password: n3w-pa55\n',
      secret: 'n3w-pa55',
    },
    {
      name: 'an unquoted value that starts with *',
      text: 'apis:\n  mqtt:\n    type: mqtt\n    password: *s3cr3t\n',
      secret: 's3cr3t',
    },
  ];

  it.each(cases)('[03 §4] static file, $name: not in the issue', async ({ text, secret }) => {
    await dir.writeStatic(text);

    const read = await readConfig(dir.files);

    const issues = read.ok ? [] : read.issues;
    expect(causes(issues)).toEqual([{ path: ['static'], code: 'type' }]);
    expect(JSON.stringify(issues)).not.toContain(secret);
  });

  it.each(cases)('[03 §4] dynamic file, $name: not in the issue', async ({ text, secret }) => {
    await dir.writeStatic('main: { dynamicConfig: true }\n');
    await dir.writeDynamic(text);

    const { dynamic } = await contentsOf(dir.files);

    const issue = dynamic.state === 'unparsable' ? dynamic.issue : undefined;
    expect(issue).toMatchObject({ path: ['dynamic'], code: 'type' });
    expect(JSON.stringify(issue)).not.toContain(secret);
  });
});
