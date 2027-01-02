import type { Page } from 'playwright';
import { z } from 'zod';

const sent = z.looseObject({ method: z.string().optional(), address: z.string().optional() });

/**
 * What the page sends about `address`: `SUBSCRIBE`, `UNSUBSCRIBE`. Call it before `goto`.
 *
 * @returns grows with each message
 */
export function sentMethods(page: Page, address: string): readonly string[] {
  const methods: string[] = [];
  page.on('websocket', (socket) => {
    socket.on('framesent', ({ payload }) => {
      const message = sent.parse(JSON.parse(String(payload)));
      if (message.address === address && message.method !== undefined) methods.push(message.method);
    });
  });
  return methods;
}
