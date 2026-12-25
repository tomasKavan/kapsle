import type { Value } from '@kapsle/module-sdk';

/** The thread or process of one instance, as its `Runner` sees it (02 §10.9). */
export interface WorkerHandle {
  postMessage(msg: Value): void;
  onMessage(cb: (msg: Value) => void): void;
  onError(cb: (e: Error) => void): void;
  onExit(cb: (code: number) => void): void;
  terminate(): Promise<void>;
}
