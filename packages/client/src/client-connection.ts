import type { ClientSocket } from './client-socket.js';
import { connectionLost } from './connection-lost.js';
import type { WireRequest } from './wire-request.js';
import type { WireResponse } from './wire-response.js';

/** One socket and what waits on it. It is lost once and never used again. Not exported. */
export class ClientConnection {
  readonly #socket: ClientSocket;
  readonly #responses = new Map<string, (response: WireResponse) => void>();
  readonly #waiting = new Set<() => void>();
  #isLost = false;

  constructor(socket: ClientSocket) {
    this.#socket = socket;
  }

  get isLost(): boolean {
    return this.#isLost;
  }

  send(message: object): void {
    this.#socket.send(JSON.stringify(message));
  }

  /** Sends a request and resolves with its response. */
  exchange(request: WireRequest): Promise<WireResponse> {
    const response = new Promise<WireResponse>((resolve) => {
      this.#responses.set(request.id, resolve);
    });
    const unlessLost = this.unlessLost(response);
    if (!this.#isLost) this.send(request);
    return unlessLost;
  }

  /** `work`, or `connection-lost` as soon as the connection is lost. */
  unlessLost<T>(work: Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const lost = (): void => {
        reject(connectionLost());
      };
      if (this.#isLost) lost();
      else this.#waiting.add(lost);
      void work.then(resolve, reject).finally(() => this.#waiting.delete(lost));
    });
  }

  /** A response to an unknown id is ignored (33 §12). */
  receive(response: WireResponse): void {
    this.#responses.get(response.re)?.(response);
    this.#responses.delete(response.re);
  }

  lose(): void {
    this.#isLost = true;
    this.#responses.clear();
    for (const lost of this.#waiting) lost();
    this.#waiting.clear();
  }

  close(): void {
    this.lose();
    // Normal closure (RFC 6455 §7.4.1).
    this.#socket.close(1000);
  }
}
