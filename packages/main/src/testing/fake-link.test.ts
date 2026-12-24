// The fakes keep what `LinkNet`, `LinkSocket` and `RuntimeDirFs` promise; the tests of the link
// transport rest on it.
import { describe, expect, it, vi } from 'vitest';

import { FakeLinkNet } from './fake-link-net.js';
import { FakeLinkSocket } from './fake-link-socket.js';
import { FakeRuntimeDirFs } from './fake-runtime-dir-fs.js';
import { flush, written } from './link-frame-fixtures.js';

const PATH = '/run/kapsle/links/ext1.sock';

describe('the fakes of the links', () => {
  it('[05 §11] a path binds only in a directory that is there and with no file at it', async () => {
    const net = new FakeLinkNet();
    const listen = () => net.listen(PATH, () => undefined);

    await expect(listen()).rejects.toThrow('no such directory');

    net.leaveSocketFile(PATH);
    await expect(listen()).rejects.toThrow('address in use');

    await net.remove(PATH);
    await expect(listen()).resolves.toBeDefined();
  });

  it('[05 §11] nothing is reported before start: data and a close wait for it', async () => {
    const socket = new FakeLinkSocket(PATH);
    const onData = vi.fn();
    const onClose = vi.fn();

    socket.receive(Uint8Array.of(1));
    socket.close();
    await flush();
    socket.start({ onData, onClose });
    await flush();

    expect(onData.mock.calls).toEqual([[Uint8Array.of(1)]]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('[05 §11] a closed connection carries nothing and reports its close once', async () => {
    const socket = new FakeLinkSocket(PATH);
    const onData = vi.fn();
    const onClose = vi.fn();
    socket.start({ onData, onClose });

    socket.close();
    socket.drop();
    socket.write(Uint8Array.of(1));
    socket.receive(Uint8Array.of(2));
    await flush();

    expect(socket.written).toEqual([]);
    expect(onData).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('[05 §11] stat rejects when nothing is there', async () => {
    await expect(new FakeRuntimeDirFs().stat('/run')).rejects.toThrow('no such file');
  });

  it('[05 §11] a missing connection or half a frame fails the test that reads it', () => {
    const socket = new FakeLinkSocket(PATH);
    socket.write(Uint8Array.of(0, 0, 0, 9, 123));

    expect(() => written(socket)).toThrow('only in part');
    expect(() => written(undefined)).toThrow('no such connection');
  });

  it('[05 §11] a refused path fails with the reason until it is served', async () => {
    const net = new FakeLinkNet();

    net.refuse(PATH, 'connect EACCES');
    await expect(net.connect(PATH)).resolves.toEqual({ ok: false, detail: 'connect EACCES' });

    net.serve(PATH);
    await expect(net.connect(PATH)).resolves.toMatchObject({ ok: true });
  });

  it('[05 §11] an accept fails only where a listener asked to hear of it', async () => {
    const net = new FakeLinkNet();
    const onError = vi.fn();
    await net.makeDir('/run/kapsle/links');
    const server = await net.listen(PATH, () => undefined, onError);

    net.failAccept(PATH, 'accept EMFILE');
    await server.close();

    expect(onError.mock.calls).toEqual([['accept EMFILE']]);
    expect(() => {
      net.failAccept(PATH, 'accept EMFILE');
    }).toThrow('no error listener');
  });

  it('[05 §11] a break is reported with its reason, unless it was closed before', async () => {
    const broken = new FakeLinkSocket(PATH);
    const closed = new FakeLinkSocket(PATH);
    const onBroken = vi.fn();
    const onClosed = vi.fn();
    broken.start({ onData: vi.fn(), onClose: onBroken });
    closed.start({ onData: vi.fn(), onClose: onClosed });

    broken.drop('read ECONNRESET');
    closed.close();
    closed.drop('read ECONNRESET');
    await flush();

    expect(onBroken.mock.calls).toEqual([['read ECONNRESET']]);
    expect(onClosed.mock.calls).toEqual([[undefined]]);
  });
});
