import type { LocalizedText } from '@kapsle/client';

import type { AppHost } from '../app-host.js';
import { checkHostArgument } from '../check-host-argument.js';
import { FakeInspectorHost, type FakeInspectorHostOptions } from './fake-inspector-host.js';

/** The world a `FakeAppHost` starts with. */
export interface FakeAppHostOptions<C> extends FakeInspectorHostOptions {
  readonly instance: AppHost<C>['instance'];
}

/** The fake host of an app instance. */
export class FakeAppHost<C> extends FakeInspectorHost implements AppHost<C> {
  readonly instance: AppHost<C>['instance'];
  readonly menu: { setLabel(text: LocalizedText): void } = {
    setLabel: (text) => {
      checkHostArgument('menu.setLabel', text);
      this.#menuLabels.push(text);
    },
  };
  readonly #menuLabels: LocalizedText[] = [];

  constructor(opts: FakeAppHostOptions<C>) {
    super(opts);
    this.instance = opts.instance;
  }

  /** Every label of `menu.setLabel`, in order. */
  get menuLabels(): readonly LocalizedText[] {
    return this.#menuLabels;
  }
}
