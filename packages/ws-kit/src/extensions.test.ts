import type { Control } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import type { Session } from './session.js';
import type { FakeWireClient } from './testing/fake-wire-client.js';
import {
  deferred,
  first,
  type Rig,
  rig,
  sessionRecorder,
} from './testing/session-host-fixtures.js';
import type { WsExtension } from './ws-extension.js';
import { ws } from './ws.js';

const helloFrame: unknown = expect.objectContaining({ type: 'hello', apiId: 'ws' });

/** An extension that logs its `onConnection` under `name` and then runs `then`. */
function step(
  name: string,
  calls: string[],
  then: (session: Session) => Promise<void> = () => Promise.resolve(),
): WsExtension {
  return {
    onConnection: (session) => {
      calls.push(name);
      return then(session);
    },
  };
}

/** An extension that owns `types` and keeps what `onMessage` gets. */
function owner(...types: string[]): {
  extension: WsExtension;
  got: { session: Session; msg: Control }[];
} {
  const got: { session: Session; msg: Control }[] = [];
  return {
    got,
    extension: {
      messageTypes: types,
      onMessage: (session, msg) => {
        got.push({ session, msg });
      },
    },
  };
}

/** An extension that notes its `onClose` in `closed`, and runs `onConnection` when it has one. */
function watched(
  name: string,
  closed: string[],
  onConnection?: (session: Session) => Promise<void>,
): WsExtension {
  return {
    ...(onConnection === undefined ? {} : { onConnection }),
    onClose: () => {
      closed.push(name);
    },
  };
}

describe('extensions at the connection', () => {
  it('[33 §13] extensions run in list order; a WsRefusal stops the next ones', async () => {
    const calls: string[] = [];
    const r = rig([
      step('a', calls),
      step('b', calls, () => Promise.reject(ws.refusal(4403))),
      step('c', calls),
    ]);

    const client = await r.open();

    expect(calls).toEqual(['a', 'b']);
    expect(client.closed?.code).toBe(4403);
  });

  it('[33 §13] after a refusal, onClose reaches only the extensions reached, the refusing one too', async () => {
    const closed: string[] = [];
    const ok = (): Promise<void> => Promise.resolve();
    const r = rig([
      watched('a', closed, ok),
      watched('b', closed, () => Promise.reject(ws.refusal(4403))),
      watched('c', closed, ok),
    ]);

    const client = await r.open();
    client.close();
    await r.settle();

    expect(closed.toSorted()).toEqual(['a', 'b']);
  });

  it('[33 §13] a client that drops during an onConnection: onClose once it settles, none for the next', async () => {
    const outcomes = {
      resolved: () => Promise.resolve(),
      refused: () => Promise.reject(ws.refusal(4401)),
      failed: () => Promise.reject(new Error('boom')),
    };
    for (const [outcome, settled] of Object.entries(outcomes)) {
      const closed: string[] = [];
      const slow = deferred();
      const r = rig([
        watched('a', closed, () => Promise.resolve()),
        watched('b', closed, () => slow.promise.then(settled)),
        watched('c', closed, () => Promise.resolve()),
        watched('d', closed),
      ]);
      const client = await r.open();

      client.close();
      await r.settle();
      expect(closed, outcome).not.toContain('b');

      slow.resolve();
      await r.settle();
      expect(closed.toSorted(), outcome).toEqual(['a', 'b']);
    }
  });

  it('[33 §2] only control messages are sent before the server hello', async () => {
    const r = rig([
      {
        messageTypes: ['auth'],
        onConnection: async (session) => {
          session.send({ type: 'auth_required' });
          await session.receive('auth', 5_000);
          session.send({ type: 'auth_ok' });
        },
      },
    ]);
    const client = await r.open();
    expect(client.received).toEqual([{ type: 'auth_required' }]);

    client.send({ type: 'auth', token: 't' });
    await r.settle();

    expect(client.received).toEqual([{ type: 'auth_required' }, { type: 'auth_ok' }, helloFrame]);
  });

  it('[33 §2] a rejection closes with the code and reason of the extension', async () => {
    const r = rig([{ onConnection: () => Promise.reject(ws.refusal(4401, 'no auth')) }]);

    const client = await r.open();

    expect(client.closed).toEqual({ code: 4401, reason: 'no auth' });
    expect(client.received).toEqual([]);
  });

  it('[33 §2] the server hello waits for every async onConnection, one after another', async () => {
    const calls: string[] = [];
    const a = deferred();
    const b = deferred();
    const r = rig([step('a', calls, () => a.promise), step('b', calls, () => b.promise)]);
    const client = await r.open();
    expect(calls).toEqual(['a']);

    a.resolve();
    await r.settle();
    expect(calls).toEqual(['a', 'b']);
    expect(client.received).toEqual([]);

    b.resolve();
    await r.settle();
    expect(client.received).toEqual([helloFrame]);
  });
});

describe('session', () => {
  it('[33 §7] each session has its own id and state, passed from one extension to the next', async () => {
    const seen: { id: string; found: unknown; auth: unknown }[] = [];
    const r = rig([
      {
        onConnection: (session) => {
          const found = session.state.auth;
          session.state.auth = session.hello.client;
          seen.push({ id: session.id, found, auth: undefined });
          return Promise.resolve();
        },
      },
      {
        onConnection: (session) => {
          const entry = seen.find((s) => s.id === session.id);
          if (entry !== undefined) entry.auth = session.state.auth;
          return Promise.resolve();
        },
      },
    ]);

    await r.open({ client: 'one' });
    await r.open({ client: 'two' });

    expect(seen.map(({ found, auth }) => ({ found, auth }))).toEqual([
      { found: undefined, auth: 'one' },
      { found: undefined, auth: 'two' },
    ]);
    expect(new Set(seen.map((s) => s.id)).size).toBe(2);
  });

  it('[33 §7] session.upgrade is what the connection was accepted with', async () => {
    const recorder = sessionRecorder();
    const r = rig([recorder.extension]);
    const upgrade = { ip: '10.0.0.7', headers: { 'user-agent': 'test' } };
    const frames: ((frame: string) => void)[] = [];

    r.host.acceptConnection(
      {
        send: () => undefined,
        onFrame: (cb) => {
          frames.push(cb);
        },
        onClose: () => undefined,
        close: () => undefined,
      },
      upgrade,
    );
    first(frames)(JSON.stringify({ type: 'hello', v: 1 }));
    await r.settle();

    expect(first(recorder.sessions).upgrade).toEqual(upgrade);
  });

  it('[33 §7] session.send reaches the client', async () => {
    const recorder = sessionRecorder();
    const r = rig([recorder.extension]);
    const client = await r.open();
    const other = await r.open();

    first(recorder.sessions).send({ type: 'note', text: 'hi' });
    await r.settle();

    expect(client.received).toEqual([helloFrame, { type: 'note', text: 'hi' }]);
    expect(other.received).toEqual([helloFrame]);
  });

  it('[33 §7] session.receive resolves with the control message of its type', async () => {
    const got: Control[] = [];
    const r = rig([
      {
        messageTypes: ['auth'],
        onConnection: async (session) => {
          session.send({ type: 'auth_required' });
          got.push(await session.receive('auth', 5_000));
        },
      },
    ]);
    const client = await r.open();

    client.send({ type: 'auth', token: 't' });
    await r.settle();

    expect(got).toEqual([{ type: 'auth', token: 't' }]);
    expect(client.closed).toBeNull();
  });

  it('[33 §7] session.receive rejects after timeoutMs', async () => {
    let failed = false;
    const r = rig([
      {
        onConnection: async (session) => {
          try {
            await session.receive('auth', 3_000);
          } catch {
            failed = true;
            throw ws.refusal(4408);
          }
        },
      },
    ]);
    const client = await r.open();

    await r.advance(2_999);
    expect(failed).toBe(false);

    await r.advance(1);
    expect(failed).toBe(true);
    expect(client.closed?.code).toBe(4408);
  });

  it('[33 §7] session.receive outside onConnection rejects', async () => {
    const recorder = sessionRecorder();
    const r = rig([recorder.extension]);
    await r.open();

    await expect(first(recorder.sessions).receive('auth', 5_000)).rejects.toThrow();
  });

  it('[33 §7] during onConnection, a control type it does not receive closes with 4400', async () => {
    // Owned by the second extension, which is not the running one.
    const later = owner('renew');
    const r = rig([
      {
        messageTypes: ['auth'],
        onConnection: async (session) => {
          await session.receive('auth', 5_000);
        },
      },
      later.extension,
    ]);

    for (const type of ['other', 'renew']) {
      const client = await r.open();
      expect(client.closed).toBeNull();
      client.send({ type });
      await r.settle();
      expect(client.closed?.code, type).toBe(4400);
    }
    expect(later.got).toEqual([]);
  });

  it('[33 §7] once open, a control message goes to the extension that owns its type', async () => {
    const auth = owner('auth');
    const lang = owner('lang', 'zone');
    const recorder = sessionRecorder();
    const r = rig([recorder.extension, auth.extension, lang.extension]);
    const client = await r.open();

    client.send({ type: 'zone', zone: 'UTC' });
    client.send({ type: 'auth', token: 't' });
    await r.settle();

    const session = first(recorder.sessions);
    expect(lang.got.map((g) => g.msg)).toEqual([{ type: 'zone', zone: 'UTC' }]);
    expect(auth.got.map((g) => g.msg)).toEqual([{ type: 'auth', token: 't' }]);
    expect(first(auth.got).session.id).toBe(session.id);
  });

  it('[33 §7] once open, an unowned type is ignored and the connection stays', async () => {
    const auth = owner('auth');
    const r = rig([auth.extension]);
    const client = await r.open();

    client.send({ type: 'nobody' });
    await r.settle();
    client.send({ type: 'auth' });
    await r.settle();

    expect(client.closed).toBeNull();
    expect(client.received).toEqual([helloFrame]);
    expect(auth.got.map((g) => g.msg)).toEqual([{ type: 'auth' }]);
  });

  it('[33 §7] two extensions claiming one type fail the start', () => {
    expect(() => rig([owner('auth').extension, owner('lang').extension])).not.toThrow();
    expect(() => rig([owner('auth').extension, owner('lang', 'auth').extension])).toThrow();
  });

  it('[33 §7] session.close closes the connection with its code and reason', async () => {
    const recorder = sessionRecorder();
    const r = rig([recorder.extension]);
    const client = await r.open();

    first(recorder.sessions).close(4403, 'revoked');
    await r.settle();

    expect(client.closed).toEqual({ code: 4403, reason: 'revoked' });
  });

  it('[33 §7] onClose is called once per extension when an open session ends', async () => {
    const closed: string[] = [];
    const recorder = sessionRecorder();
    const watch = (name: string): WsExtension => ({
      onClose: (session) => {
        closed.push(`${name} ${session.id}`);
      },
    });
    const r = rig([recorder.extension, watch('a'), watch('b')]);
    const byClient = await r.open();
    await r.open();
    const [one, two] = recorder.sessions.map((s) => s.id);

    byClient.close();
    await r.settle();
    expect(closed.toSorted()).toEqual([`a ${String(one)}`, `b ${String(one)}`]);

    closed.length = 0;
    recorder.sessions[1]?.close(4403);
    await r.settle();
    expect(closed.toSorted()).toEqual([`a ${String(two)}`, `b ${String(two)}`]);
  });

  it('[33 §7] when the server ends the connection during an onConnection, onClose waits for it', async () => {
    const endings = [
      {
        code: 4400,
        end: (_r: Rig, client: FakeWireClient) => {
          void client.request('ONB:2.unipi.ro.04', 'GET');
          return Promise.resolve();
        },
      },
      { code: 1001, end: (r: Rig) => r.host.stop() },
    ];
    for (const { code, end } of endings) {
      const closed: string[] = [];
      const slow = deferred();
      const r = rig([
        watched('a', closed, () => Promise.resolve()),
        watched('b', closed, () => slow.promise),
        watched('c', closed),
      ]);
      const client = await r.open();

      const ended = end(r, client);
      await r.settle();
      expect(client.closed?.code).toBe(code);
      expect(closed, String(code)).not.toContain('b');

      slow.resolve();
      await ended;
      await r.settle();
      expect(closed.toSorted(), String(code)).toEqual(['a', 'b']);
    }
  });

  it('[33 §7] an extension without onConnection gets onClose only when its place was reached', async () => {
    const closed: string[] = [];
    const r = rig([
      watched('before', closed),
      { onConnection: () => Promise.reject(ws.refusal(4403)) },
      watched('after', closed),
    ]);

    await r.open();

    expect(closed).toEqual(['before']);
  });

  it('[33 §7] a connection with no client hello reaches no extension and calls no onClose', async () => {
    const closed: string[] = [];
    const r = rig([watched('a', closed), watched('b', closed, () => Promise.resolve())]);
    const client = r.connect();

    await r.advance(10_000);

    expect(client.closed?.code).toBe(4408);
    expect(closed).toEqual([]);
  });

  it('[33 §7] an onClose that throws does not keep the others from theirs', async () => {
    const thrower: WsExtension = {
      onClose: () => {
        throw new Error('boom');
      },
    };
    const closed: string[] = [];
    let refuse = false;
    const last = (): Promise<void> =>
      refuse ? Promise.reject(ws.refusal(4403)) : Promise.resolve();
    const r = rig([watched('a', closed), thrower, watched('b', closed, last)]);

    const client = await r.open();
    client.close();
    await r.settle();
    expect(closed.toSorted(), 'open session').toEqual(['a', 'b']);

    closed.length = 0;
    refuse = true;
    await r.open();
    expect(closed.toSorted(), 'refusal').toEqual(['a', 'b']);
  });

  it('[33 §7] ws.refusal makes an Error with code and reason', () => {
    const withReason = ws.refusal(4401, 'no auth');
    const bare = ws.refusal(4403);

    expect(withReason).toBeInstanceOf(Error);
    expect(withReason).toMatchObject({ code: 4401, reason: 'no auth' });
    expect(bare.code).toBe(4403);
    expect(bare.reason).toBeUndefined();
  });

  it('[33 §7] after such a throw, onClose reaches the extensions reached, the thrower too', async () => {
    const closed: string[] = [];
    const r = rig([
      watched('a', closed, () => Promise.resolve()),
      watched('b', closed, () => Promise.reject(new Error('boom'))),
      watched('c', closed),
    ]);

    await r.open();

    expect(closed.toSorted()).toEqual(['a', 'b']);
  });

  it('[33 §7] an onConnection that throws something else closes with 1011 and is logged', async () => {
    const calls: string[] = [];
    const r = rig([step('a', calls, () => Promise.reject(new Error('boom'))), step('b', calls)]);

    const client = await r.open();

    expect(client.closed?.code).toBe(1011);
    expect(client.received).toEqual([]);
    expect(calls).toEqual(['a']);
    expect(r.log.entries.map((e) => e.level)).toContainEqual(
      expect.stringMatching(/^(warn|error|fatal)$/),
    );
  });
});
