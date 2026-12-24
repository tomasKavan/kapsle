import { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import type { LinkEnvelope } from './link-envelope.js';
import { createFrameDecoder, encodeFrame } from './link-frames.js';
import { createLinkListener } from './link-listener.js';
import { FakeLinkNet } from './testing/fake-link-net.js';
import {
  apiHello,
  event,
  failure,
  flush,
  frameOf,
  frameOfText,
  notEnvelopes,
  request,
  response,
} from './testing/link-frame-fixtures.js';

const PATH = '/run/kapsle/links/ext1.sock';

/** One accepted connection, past its hello. */
async function accepted() {
  const net = new FakeLinkNet();
  const onEnvelope = vi.fn<(envelope: LinkEnvelope) => void>();
  const onClose = vi.fn<() => void>();
  await createLinkListener(
    { path: PATH, log: new FakeLogger(), accept: () => ({ onEnvelope, onClose }) },
    { net },
  );
  const socket = net.dial(PATH);
  socket.receive(frameOf(apiHello));
  await flush();
  return { socket, onEnvelope, onClose };
}

describe('frames', () => {
  it.each([
    ['Request', request],
    ['Response', response],
    ['failed Response', failure],
    ['Event', event],
  ])('[05 §11] a %s crosses as one length-prefixed frame', (_name, envelope) => {
    const frame = Buffer.from(encodeFrame(envelope));

    expect(frame.readUInt32BE(0)).toBe(frame.length - 4);
    expect(JSON.parse(frame.subarray(4).toString('utf8'))).toEqual(envelope);
    expect(createFrameDecoder().push(frame)).toEqual({ ok: true, values: [envelope] });
  });

  it.each([
    ['Request', request],
    ['Response', response],
    ['failed Response', failure],
    ['Event', event],
  ])('[05 §11] a received %s is delivered as it was sent', async (_name, envelope) => {
    const { socket, onEnvelope } = await accepted();

    socket.receive(frameOf(envelope));
    await flush();

    expect(onEnvelope.mock.calls).toEqual([[envelope]]);
    expect(socket.closed).toBe(false);
  });

  it('[05 §11] several frames in one chunk arrive in order', () => {
    const chunk = Buffer.concat([frameOf(request), frameOf(response), frameOf(event)]);

    expect(createFrameDecoder().push(chunk)).toEqual({
      ok: true,
      values: [request, response, event],
    });
  });

  it('[05 §11] a frame split in two anywhere, also inside the prefix, arrives once', () => {
    const frame = frameOf(request);

    for (let cut = 1; cut < frame.length; cut += 1) {
      const decoder = createFrameDecoder();
      expect(decoder.push(frame.subarray(0, cut))).toEqual({ ok: true, values: [] });
      expect(decoder.push(frame.subarray(cut))).toEqual({ ok: true, values: [request] });
    }
  });

  it('[05 §11] frames that arrive byte by byte each arrive once', () => {
    const decoder = createFrameDecoder();
    const stream = Buffer.concat([frameOf(request), frameOf(event)]);

    const values = [...stream].flatMap((byte) => decoder.push(Uint8Array.of(byte)).values);

    expect(values).toEqual([request, event]);
  });

  it('[05 §11] non-ASCII text survives: the length counts bytes', () => {
    const text: LinkEnvelope = { ...event, value: 'Kotelna – 21 °C 🔥' };
    const frame = Buffer.from(encodeFrame(text));

    expect(frame.readUInt32BE(0)).toBe(frame.length - 4);
    const chunk = Buffer.concat([frame, encodeFrame(response)]);
    expect(createFrameDecoder().push(chunk)).toEqual({ ok: true, values: [text, response] });
  });

  it('[05 §11] the decoder reports a body that is not JSON, after the frames before it', () => {
    const chunk = Buffer.concat([frameOf(request), frameOfText('{"v":1,')]);

    expect(createFrameDecoder().push(chunk)).toEqual({ ok: false, values: [request] });
  });

  it('[05 §11] a body that is not JSON closes the connection', async () => {
    const { socket, onEnvelope, onClose } = await accepted();

    socket.receive(frameOfText('{"v":1,'));
    await flush();

    expect(socket.closed).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onEnvelope).not.toHaveBeenCalled();
  });

  it.each(notEnvelopes)(
    '[05 §11] JSON that is no envelope (%s) closes the connection',
    async (_name, body) => {
      const { socket, onEnvelope, onClose } = await accepted();

      socket.receive(frameOf(body));
      await flush();

      expect(socket.closed).toBe(true);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onEnvelope).not.toHaveBeenCalled();
    },
  );
});
