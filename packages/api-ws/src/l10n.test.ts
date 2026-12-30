import type { Value } from '@kapsle/module-sdk';
import type { WsExtension } from '@kapsle/ws-kit';
import { describe, expect, it } from 'vitest';

import type { L10nConfig } from './l10n-config.js';
import { createL10n } from './l10n.js';
import {
  answered,
  both,
  context,
  FORM,
  introspected,
  members,
  open,
  pushed,
  responded,
  textDriver,
  wire,
  type Context,
  type FakeSession,
  type Opening,
  type TextDriver,
} from './testing/l10n-fixtures.js';

interface Rig extends Context {
  readonly driver: TextDriver;
  readonly l10n: WsExtension;
  open(opening?: Opening): Promise<FakeSession>;
  /** The `title` a `GET` of the `text` reading gives `session`. */
  title(session: FakeSession): Promise<Value>;
  /** A new full `$introspect` answer as `session` gets it. */
  full(session: FakeSession): Promise<Value>;
}

async function rig(config: Partial<L10nConfig> = {}): Promise<Rig> {
  const made = context();
  const driver = textDriver();
  const l10n = createL10n(made.ctx, { defaultLang: 'en', cacheEntries: 64, ...config });
  await made.load(driver);
  return {
    ...made,
    driver,
    l10n,
    open: (opening) => open(l10n, opening),
    title: async (session) =>
      answered(l10n, session, { method: 'GET', at: 'title' }, await driver.ask('GET', 'title')),
    full: async (session) => introspected(l10n, session, await driver.ask('GET', '$introspect')),
  };
}

/** A session with the list `lang`. */
const speaking = (r: Rig, ...lang: string[]) => r.open({ lang });

const CS = 'Kitchen (cs)';
const lang = (...tags: string[]) => ({ type: 'lang', lang: tags });

/** The schema of a field of a kind in an introspection answer. */
const field = (kind: string, key: string, members: object) => ({
  kinds: { [kind]: { fields: { [key]: members } } },
});

describe('the language of a session', () => {
  it.each<[string, string[], string]>([
    ["`['de', 'cs']` gets `cs`", ['de', 'cs'], CS],
    ['`cs-CZ` gets `cs`', ['cs-CZ'], CS],
    ['a language no text has gets `en`', ['fr'], 'Kitchen'],
  ])('[32 §2] %s', async (_name, tags, title) => {
    const r = await rig({ defaultLang: 'cs' });

    await expect(r.title(await r.open({ lang: tags }))).resolves.toBe(title);
  });

  it('[32 §2] `hello.lang` goes before `Accept-Language` and `defaultLang`', async () => {
    const r = await rig({ defaultLang: 'de' });

    const session = await r.open({ lang: ['cs'], acceptLanguage: 'fr' });

    expect(session.sent).toEqual([lang('cs')]);
    await expect(r.title(session)).resolves.toBe(CS);
  });

  it('[32 §2] `Accept-Language` goes before `defaultLang`', async () => {
    const r = await rig({ defaultLang: 'de' });

    const session = await r.open({ acceptLanguage: 'cs' });

    expect(session.sent).toEqual([lang('cs')]);
    await expect(r.title(session)).resolves.toBe(CS);
  });

  it('[32 §2] no `lang` and no `Accept-Language` gets `defaultLang`', async () => {
    const r = await rig({ defaultLang: 'cs' });

    const session = await r.open();

    expect(session.sent).toEqual([lang('cs')]);
    await expect(r.title(session)).resolves.toBe(CS);
  });

  it('[32 §2] `Accept-Language` is ordered by `q`', async () => {
    const r = await rig();

    const session = await r.open({ acceptLanguage: 'de;q=0.5, cs;q=0.9, fr' });

    expect(session.sent).toEqual([lang('fr', 'cs', 'de')]);
  });

  it('[32 §2] the `*` of `Accept-Language` is ignored', async () => {
    const r = await rig();

    const session = await r.open({ acceptLanguage: '*, cs;q=0.5' });

    expect(session.sent).toEqual([lang('cs')]);
    await expect(r.title(session)).resolves.toBe(CS);
  });

  it('[32 §2] an `Accept-Language` of `*` alone gets `defaultLang`', async () => {
    const r = await rig({ defaultLang: 'cs' });

    const session = await r.open({ acceptLanguage: '*' });

    expect(session.sent).toEqual([lang('cs')]);
  });

  it('[32 §2] one tag as a string is a list of one', async () => {
    const r = await rig();

    const session = await r.open({ lang: 'cs' });

    expect(session.sent).toEqual([lang('cs')]);
    await expect(r.title(session)).resolves.toBe(CS);
  });

  const EIGHT = ['aa', 'ab', 'ae', 'af', 'ak', 'am', 'an', 'ar'];

  it.each<[string, Opening]>([
    ['`hello.lang`', { lang: [...EIGHT, 'cs'] }],
    ['`Accept-Language`', { acceptLanguage: [...EIGHT, 'cs'].join(', ') }],
  ])('[32 §2] of %s at most 8 tags are kept', async (_name, opening) => {
    const r = await rig();

    const session = await r.open(opening);

    expect(session.sent).toEqual([lang(...EIGHT)]);
    await expect(r.title(session)).resolves.toBe('Kitchen');
  });

  it('[32 §2] a malformed tag is dropped', async () => {
    const r = await rig();

    const session = await r.open({ lang: ['c s', '', 'cs_CZ', 7, 'cs'] });

    expect(session.sent).toEqual([lang('cs')]);
  });

  it('[32 §2] `*`: introspection and values arrive as the driver sent them', async () => {
    const r = await rig({ defaultLang: 'cs' });
    const session = await r.open({ lang: '*' });
    const introspection = await r.driver.ask('GET', '$introspect');

    expect(session.sent).toEqual([lang('*')]);
    expect(introspected(r.l10n, session, structuredClone(introspection))).toEqual(introspection);
    for (const at of ['title', 'box', 'form']) {
      const body = await r.driver.ask('GET', at);
      await expect(
        answered(r.l10n, session, { method: 'GET', at }, structuredClone(body)),
      ).resolves.toEqual(body);
      expect(pushed(r.l10n, session, at, structuredClone(body))).toMatchObject({ value: body });
    }
  });
});

describe('the control messages', () => {
  it('[32 §3] `onConnection` sends `lang` with the list of the session', async () => {
    const r = await rig();

    const session = await speaking(r, 'cs', 'en');

    expect(session.sent).toEqual([lang('cs', 'en')]);
  });

  it('[32 §3] `setLang` is answered by `lang` and changes what is resolved', async () => {
    const r = await rig();
    const session = await speaking(r, 'en');
    await expect(r.full(session)).resolves.toMatchObject({
      groups: { lights: { label: 'Lights' } },
    });

    await r.l10n.onMessage?.(session, { type: 'setLang', lang: ['cs'] });

    expect(session.sent).toEqual([lang('en'), lang('cs')]);
    await expect(r.title(session)).resolves.toBe(CS);
    await expect(r.full(session)).resolves.toMatchObject({
      groups: { lights: { label: 'Lights (cs)' } },
    });
  });

  it('[32 §3] `setLang` to `*` stops resolving', async () => {
    const r = await rig();
    const session = await speaking(r, 'cs');

    await r.l10n.onMessage?.(session, { type: 'setLang', lang: '*' });

    expect(session.sent.at(-1)).toEqual(lang('*'));
    await expect(r.title(session)).resolves.toEqual(both('Kitchen'));
  });

  it('[32 §3] l10n owns the types `lang` and `setLang`', async () => {
    const r = await rig();

    expect([...(r.l10n.messageTypes ?? [])].sort()).toEqual(['lang', 'setLang']);
  });
});

describe('what is resolved in an introspection', () => {
  it('[32 §4] label, hint, helpMd and enumLabels of a `schema`', async () => {
    const r = await rig();

    const payload = await r.full(await speaking(r, 'cs'));

    expect(payload).toMatchObject(
      field('l10n.mode', '@', {
        schema: {
          label: 'Mode (cs)',
          hint: 'Mode hint (cs)',
          helpMd: 'Mode help (cs)',
          enumValues: ['auto', 'off'],
          enumLabels: { auto: 'Auto (cs)', off: 'Off (cs)' },
        },
      }),
    );
  });

  it('[32 §4] annotations of a `setSchema`, an `argsSchema` and a method result', async () => {
    const r = await rig();

    const payload = await r.full(await speaking(r, 'cs'));

    expect(payload).toMatchObject({
      kinds: {
        'l10n.lamp': {
          fields: {
            '@': {
              schema: { fields: { on: { label: 'State (cs)' } } },
              setSchema: { fields: { command: { label: 'Command (cs)' } } },
            },
            blink: {
              schema: { fields: { message: { label: 'Message (cs)' } } },
              argsSchema: { fields: { why: { label: 'Why (cs)' } } },
            },
          },
        },
      },
    });
  });

  it('[32 §4] annotations nested in arrays, records, unions and a member named `label`', async () => {
    const r = await rig();

    const payload = await r.full(await speaking(r, 'cs'));

    expect(payload).toMatchObject(
      field('l10n.box', '@', {
        schema: { fields: { label: { type: 'primitive', label: 'Label member (cs)' } } },
      }),
    );
  });

  it('[32 §4] the `label` of each group', async () => {
    const r = await rig();

    await expect(r.full(await speaking(r, 'cs'))).resolves.toMatchObject({
      groups: { lights: { label: 'Lights (cs)' } },
    });
  });

  it('[32 §4] the name of a device is left as sent', async () => {
    const r = await rig();

    const { devices } = members(await r.full(await speaking(r, 'cs')));

    expect(devices).toContainEqual({ tail: 'lamp', kind: 'l10n.lamp', label: 'Hall lamp' });
  });

  const added = {
    groups: { late: { label: 'Late (cs)' } },
    devices: { extra: { kind: 'l10n.mode', group: 'late' } },
  };

  it('[32 §4] a change of introspection answered to `GET` with `since`', async () => {
    const r = await rig();
    const session = await speaking(r, 'cs');
    const before = await r.load(r.driver);
    r.driver.grow('extra');
    await r.load(r.driver);

    const change = await r.driver.ask('GET', '$introspect', {
      options: { since: { ...before.generation } },
    });

    expect(change).toMatchObject({ form: 'change' });
    expect(introspected(r.l10n, session, change)).toMatchObject(added);
  });

  it('[32 §4] a pushed change of introspection, a removed group staying `null`', async () => {
    const r = await rig();
    const session = await speaking(r, 'cs');
    const before = await r.load(r.driver);
    r.driver.grow('extra');
    await r.load(r.driver);
    const change = await r.driver.ask('GET', '$introspect', {
      options: { since: { ...before.generation } },
    });
    const read = members(change);
    const value = wire({ ...read, groups: { ...members(read['groups']), gone: null } });

    const event = pushed(r.l10n, session, '$introspect', value);

    expect(event).toMatchObject({
      address: 'd1:$introspect',
      seq: 1,
      value: { ...added, groups: { ...added.groups, gone: null } },
    });
  });

  it('[32 §4] the kinds a change carries', async () => {
    const r = await rig();
    const session = await speaking(r, 'cs');
    const { kinds, generation, ...full } = await r.load(r.driver);
    const change = wire({
      driverId: full.driverId,
      type: 'driver-kit',
      form: 'change',
      from: generation,
      to: { epoch: generation.epoch, n: generation.n + 1 },
      devices: {},
      kinds: { 'l10n.mode': kinds['l10n.mode'] },
    });

    expect(introspected(r.l10n, session, change)).toMatchObject(
      field('l10n.mode', '@', { schema: { label: 'Mode (cs)' } }),
    );
  });
});

describe('what is resolved in a value', () => {
  it('[32 §4] a `text` value of `GET`, `SET` and an event', async () => {
    const r = await rig();
    const session = await speaking(r, 'cs');
    const value = both('Panel');

    for (const method of ['GET', 'SET'] as const) {
      await expect(
        answered(r.l10n, session, { method, at: 'panel.heading', payload: value }, value),
      ).resolves.toBe('Panel (cs)');
    }
    expect(pushed(r.l10n, session, 'panel.heading', value)).toEqual({
      address: 'd1:panel.heading',
      seq: 1,
      value: 'Panel (cs)',
    });
  });

  it('[32 §4] a `text` of a sibling field, by its own address', async () => {
    const r = await rig();
    const session = await speaking(r, 'cs');

    await expect(
      answered(r.l10n, session, { method: 'GET', at: 'panel.note' }, both('Note')),
    ).resolves.toBe('Note (cs)');
  });

  it('[32 §4] the `text` in the result of a method', async () => {
    const r = await rig();
    r.driver.lamp.callResult('blink', { ok: true, result: { message: both('Done') } });
    const body = await r.driver.ask('CALL', 'lamp.blink', { payload: { why: 'x' } });

    await expect(
      answered(r.l10n, await speaking(r, 'cs'), { method: 'CALL', at: 'lamp.blink' }, body),
    ).resolves.toEqual({ message: 'Done (cs)' });
  });

  const resolvedBox = {
    title: 'Box (cs)',
    label: 'typed',
    plain: 'plain',
    tags: { en: 'tag en', cs: 'tag cs' },
    data: { en: 'data en', cs: 'data cs' },
    items: [{ title: 'Item (cs)' }, { title: 'only English' }],
    byKey: { first: 'First (cs)' },
    either: { kind: 'shown', name: 'Shown (cs)' },
  };

  it('[32 §4] `text` nested in a struct, record, array and union, nothing else', async () => {
    const r = await rig();
    const session = await speaking(r, 'cs');
    const body = await r.driver.ask('GET', 'box');

    await expect(
      answered(r.l10n, session, { method: 'GET', at: 'box' }, structuredClone(body)),
    ).resolves.toEqual(resolvedBox);
    expect(pushed(r.l10n, session, 'box', body)).toMatchObject({ value: resolvedBox });
  });

  it('[32 §4] the variant of a union decides what is a `text`', async () => {
    const r = await rig();
    const either = { kind: 'raw', name: { en: 'e', cs: 'c' } };

    await expect(
      answered(r.l10n, await speaking(r, 'cs'), { method: 'GET', at: 'box' }, { either }),
    ).resolves.toEqual({ either });
  });

  it('[32 §4] a plain `string` member holding a record is not resolved', async () => {
    const r = await rig();
    const body = { plain: { en: 'e', cs: 'c' } };

    await expect(
      answered(r.l10n, await speaking(r, 'cs'), { method: 'GET', at: 'box' }, body),
    ).resolves.toEqual(body);
  });

  it('[32 §4] the answer with `returnFields` is walked field by field', async () => {
    const r = await rig();
    const options = { returnFields: '*' };
    const body = await r.driver.ask('GET', 'panel', { options });

    await expect(
      answered(r.l10n, await speaking(r, 'cs'), { method: 'GET', at: 'panel', options }, body),
    ).resolves.toEqual({
      heading: 'Panel (cs)',
      note: 'Note (cs)',
      raw: { en: 'raw en', cs: 'raw cs' },
    });
  });

  const resolvedForm = {
    type: 'struct',
    label: 'Form (cs)',
    fields: {
      level: {
        type: 'primitive',
        format: 'string',
        label: 'Level (cs)',
        hint: 'Level hint (cs)',
        helpMd: 'Level help (cs)',
        enumValues: ['low'],
        enumLabels: { low: 'Low (cs)' },
      },
    },
  };

  it('[32 §4] the annotations inside a `schema` value', async () => {
    const r = await rig();
    const session = await speaking(r, 'cs');

    await expect(
      answered(r.l10n, session, { method: 'GET', at: 'form' }, structuredClone(FORM)),
    ).resolves.toEqual(resolvedForm);
    expect(pushed(r.l10n, session, 'form', structuredClone(FORM))).toMatchObject({
      value: resolvedForm,
    });
  });

  it('[32 §4] each label of a `$refs` answer', async () => {
    const r = await rig();
    const payload = { type: 'room' };
    const body = await r.driver.ask('CALL', '$refs', { payload });

    await expect(
      answered(r.l10n, await speaking(r, 'cs'), { method: 'CALL', at: '$refs', payload }, body),
    ).resolves.toEqual([
      { id: 'r1', label: 'Kitchen (cs)', path: 'Ground' },
      { id: 'r2', label: 'Hall' },
    ]);
  });

  it('[32 §4] an error is left as sent', async () => {
    const r = await rig();
    const error = { kind: 'bad-payload', detail: 'no such value' } as const;

    await expect(
      responded(r.l10n, await speaking(r, 'cs'), { address: 'd1:title', method: 'GET' }, { error }),
    ).resolves.toEqual({ re: 'q1', ok: false, error });
  });
});

describe('order and cache', () => {
  it('[32 §5] same driver, generation and list: one resolved introspection', async () => {
    const r = await rig();

    const first = await r.full(await speaking(r, 'cs', 'en'));
    const second = await r.full(await speaking(r, 'cs', 'en'));

    expect(second).toBe(first);
  });

  it('[32 §5] another list gets its own entry', async () => {
    const r = await rig();

    const cs = await r.full(await speaking(r, 'cs'));
    const en = await r.full(await speaking(r, 'en'));

    expect(cs).toMatchObject({ groups: { lights: { label: 'Lights (cs)' } } });
    expect(en).toMatchObject({ groups: { lights: { label: 'Lights' } } });
  });

  it('[32 §5] a new generation replaces the entries of the driver', async () => {
    const r = await rig();
    const session = await speaking(r, 'cs');
    const old = await r.driver.ask('GET', '$introspect');
    const first = introspected(r.l10n, session, structuredClone(old));
    r.driver.grow('extra');
    await r.load(r.driver);

    await expect(r.full(session)).resolves.toMatchObject({
      groups: { late: { label: 'Late (cs)' } },
    });
    // the entry of the old generation is gone, so its payload is resolved anew
    expect(introspected(r.l10n, session, structuredClone(old))).not.toBe(first);
  });

  it('[32 §5] above `cacheEntries` the least recently used goes', async () => {
    const r = await rig({ cacheEntries: 2 });
    const cs = await speaking(r, 'cs');
    const de = await speaking(r, 'de');
    const firstCs = await r.full(cs);
    const firstDe = await r.full(de);
    await r.full(cs);

    await r.full(await speaking(r, 'en'));

    expect(await r.full(cs)).toBe(firstCs);
    expect(await r.full(de)).not.toBe(firstDe);
  });

  it('[32 §5] resolving does not change the payload it got', async () => {
    const r = await rig();
    const session = await speaking(r, 'cs');
    const introspection = await r.driver.ask('GET', '$introspect');
    const box = await r.driver.ask('GET', 'box');
    const inputs = [structuredClone(introspection), structuredClone(box)] as const;

    introspected(r.l10n, session, inputs[0]);
    await answered(r.l10n, session, { method: 'GET', at: 'box' }, inputs[1]);
    pushed(r.l10n, session, 'box', inputs[1]);

    expect(inputs).toEqual([introspection, box]);
  });
});
