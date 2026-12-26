/** Requests and events of one session over a real socket. */
import type { Method } from '@kapsle/client';
import { z } from 'zod';

import type { Client } from './ws.js';

/** A response or an event, as far as the tests read it. */
export interface Frame {
  readonly re?: string | undefined;
  readonly address?: string | undefined;
  readonly seq?: number | undefined;
  readonly value?: unknown;
  readonly ok?: boolean | undefined;
}

const frameSchema: z.ZodType<Frame> = z.looseObject({
  re: z.string().optional(),
  address: z.string().optional(),
  seq: z.number().optional(),
  value: z.unknown().optional(),
  ok: z.boolean().optional(),
});

export interface Frames {
  /** The next frame from the server. */
  next(): Promise<Frame>;
  /** Frames up to the first that `is` holds for, that one last. */
  until(is: (frame: Frame) => boolean): Promise<Frame[]>;
  /** Sends a request; returns the frames up to its response, that one last. */
  ask(method: Method, address: string, payload?: unknown): Promise<Frame[]>;
  /** `SUBSCRIBE`s; throws when it is refused. */
  subscribe(address: string): Promise<void>;
}

export function frames(session: Client): Frames {
  let sent = 0;
  const next = async (): Promise<Frame> => frameSchema.parse(await session.messages.next());
  const until = async (is: (frame: Frame) => boolean): Promise<Frame[]> => {
    const got: Frame[] = [];
    for (;;) {
      const frame = await next();
      got.push(frame);
      if (is(frame)) return got;
    }
  };
  const ask = (method: Method, at: string, payload?: unknown): Promise<Frame[]> => {
    sent += 1;
    const id = `q${String(sent)}`;
    session.send({ id, address: at, method, payload });
    return until((frame) => frame.re === id);
  };
  const subscribe = async (at: string): Promise<void> => {
    const response = (await ask('SUBSCRIBE', at)).at(-1);
    if (response?.ok !== true) throw new Error(`SUBSCRIBE ${at} refused`);
  };
  return { next, until, ask, subscribe };
}
