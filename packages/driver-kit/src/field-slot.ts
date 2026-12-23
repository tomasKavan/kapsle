import type { BindHandlers, EndpointType } from '@kapsle/module-sdk';

/** The handlers of any field. */
export type AnyHandlers = BindHandlers<unknown, unknown, string>;

export type Operation = keyof AnyHandlers;

const OPERATIONS: Readonly<Record<EndpointType['shape'], readonly Operation[]>> = {
  reading: ['onGet'],
  channel: ['onGet', 'onSet'],
  method: ['onCall'],
};

/** One bound field and what answers it (09 §3.6). */
export class FieldSlot {
  onGet: AnyHandlers['onGet'];
  onSet: AnyHandlers['onSet'];
  onCall: AnyHandlers['onCall'];

  constructor(
    readonly shape: EndpointType['shape'],
    given: AnyHandlers,
  ) {
    // Bound, so that a handler object may use `this`.
    this.onGet = given.onGet?.bind(given);
    this.onSet = given.onSet?.bind(given);
    this.onCall = given.onCall?.bind(given);
  }

  takes(operation: Operation): boolean {
    return OPERATIONS[this.shape].includes(operation);
  }

  /** Whether every wired handler fits the field's shape. */
  fits(): boolean {
    const wired = { onGet: this.onGet, onSet: this.onSet, onCall: this.onCall };
    return (['onGet', 'onSet', 'onCall'] satisfies Operation[]).every(
      (operation) => wired[operation] === undefined || this.takes(operation),
    );
  }
}
