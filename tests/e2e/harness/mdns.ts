import { Bonjour, type Service } from 'bonjour-service';
import { onTestFinished } from 'vitest';

export interface Browser {
  /** The services seen so far. */
  readonly ups: readonly Service[];
  /** Resolves for the service on `port`. */
  readonly up: (port: number) => Promise<Service>;
  /** Resolves once the service on `port` is withdrawn. */
  readonly down: (port: number) => Promise<Service>;
}

/** Browses `_kapsle._tcp`. */
export function browse(): Browser {
  const bonjour = new Bonjour();
  const ups: Service[] = [];
  const downs: Service[] = [];
  const waiting = new Set<() => void>();
  const wake = (): void => {
    for (const check of waiting) check();
  };
  const browser = bonjour.find({ type: 'kapsle', protocol: 'tcp' });
  browser.on('up', (service) => {
    ups.push(service);
    wake();
  });
  browser.on('down', (service) => {
    downs.push(service);
    wake();
  });
  onTestFinished(() => {
    browser.stop();
    bonjour.destroy();
  });
  const find = (list: readonly Service[], port: number): Promise<Service> =>
    new Promise((resolve) => {
      const check = (): void => {
        const service = list.find((s) => s.port === port);
        if (service === undefined) return;
        waiting.delete(check);
        resolve(service);
      };
      waiting.add(check);
      check();
    });
  return { ups, up: (port: number) => find(ups, port), down: (port: number) => find(downs, port) };
}
