import type { NotificationHandle } from '../notification-handle.js';
import type { NotificationSpec } from '../notification-spec.js';
import { updateNotification } from '../update-notification.js';

/** A notification of the fake host, and the user in front of it. */
export class FakeNotification implements NotificationHandle {
  readonly result: Promise<string | null>;
  #settle: (result: string | null) => void = () => undefined;
  readonly #updates: Partial<NotificationSpec>[] = [];
  #spec: NotificationSpec;
  #state: 'open' | 'picked' | 'cancelled' = 'open';

  constructor(spec: NotificationSpec) {
    this.#spec = spec;
    this.result = new Promise((resolve) => {
      this.#settle = resolve;
    });
  }

  /** As it is shown now, with every update. */
  get spec(): NotificationSpec {
    return this.#spec;
  }

  /** Every patch, in order. */
  get updates(): readonly Partial<NotificationSpec>[] {
    return this.#updates;
  }

  get cancelled(): boolean {
    return this.#state === 'cancelled';
  }

  update(patch: Partial<NotificationSpec>): void {
    const updated = updateNotification(this.#spec, patch);
    if (this.#state !== 'open') return;
    this.#updates.push(patch);
    this.#spec = updated;
  }

  cancel(): void {
    if (this.#state !== 'open') return;
    this.#state = 'cancelled';
    this.#settle(null);
  }

  /**
   * The user picks an action.
   *
   * @throws when it is closed, is no `confirm`, or has no such action
   */
  pick(actionId: string): void {
    const { mode, actions = [] } = this.#spec;
    if (this.#state !== 'open' || mode !== 'confirm' || !actions.some((a) => a.id === actionId)) {
      throw new Error(`FakeNotification: no action "${actionId}" to pick`);
    }
    this.#state = 'picked';
    this.#settle(actionId);
  }
}
