import type { LanguageTag, LocalizedText } from '@kapsle/client';
import { FakeKapsleClient } from '@kapsle/client/testing';
import { resolveText } from '@kapsle/module-sdk';

import { checkHostArgument } from '../check-host-argument.js';
import type { ConfirmRequest } from '../confirm-request.js';
import type { ExtensionHost } from '../extension-host.js';
import type { InspectorHost } from '../inspector-host.js';
import type { NotificationSpec } from '../notification-spec.js';
import type { ProofEntry } from '../proof-entry.js';
import type { ProofRequest } from '../proof.js';
import { AnswerQueue } from './answer-queue.js';
import { FakeDataScope } from './fake-data-scope.js';
import { FakeNotification } from './fake-notification.js';
import { FakePage } from './fake-page.js';

type Op = Parameters<InspectorHost['can']>[1];

/** The world a fake host starts with. */
export interface FakeInspectorHostOptions {
  /** Left out: a new one. */
  readonly client?: FakeKapsleClient;
  /** Left out: `en`. */
  readonly lang?: LanguageTag;
  /** `true`: in a mounted view, so the host has a `page`. Left out: in `background`, without one. */
  readonly mounted?: boolean;
}

/**
 * A behavioural `InspectorHost`, which is an `ExtensionHost` too. `can` allows everything until
 * `allow` says otherwise.
 */
export class FakeInspectorHost implements InspectorHost, ExtensionHost {
  readonly client: FakeKapsleClient;
  readonly data: { readonly user: FakeDataScope; readonly shared: FakeDataScope } = {
    user: new FakeDataScope(),
    shared: new FakeDataScope(),
  };
  readonly nav: { to(path: string): void } = {
    to: (path) => {
      this.#navigation.push(path);
    },
  };
  readonly page?: FakePage;
  /** The language `t` answers in. */
  lang: LanguageTag;

  readonly #access = new Map<string, boolean>();
  readonly #notifications: FakeNotification[] = [];
  readonly #confirms: ConfirmRequest[] = [];
  readonly #navigation: string[] = [];
  readonly #proofs: ProofRequest[] = [];
  readonly #confirmAnswers = new AnswerQueue<boolean>();
  readonly #proofAnswers = new AnswerQueue<ProofEntry | null>();

  constructor(opts: FakeInspectorHostOptions = {}) {
    this.client = opts.client ?? new FakeKapsleClient();
    this.lang = opts.lang ?? 'en';
    if (opts.mounted === true) this.page = new FakePage();
  }

  /** Every notification, in order, the cancelled ones too. */
  get notifications(): readonly FakeNotification[] {
    return this.#notifications;
  }

  /** Every request of `confirm`, in order. */
  get confirms(): readonly ConfirmRequest[] {
    return this.#confirms;
  }

  /** Every request of `askProof`, in order. */
  get proofs(): readonly ProofRequest[] {
    return this.#proofs;
  }

  /** Every path of `nav.to`, in order. */
  get navigation(): readonly string[] {
    return this.#navigation;
  }

  /** What `can` says to exactly this address and `op` from now on. */
  allow(address: string, op: Op, allowed: boolean): void {
    this.#access.set(accessKey(address, op), allowed);
  }

  /** The user answers the oldest open `confirm`, or the next one when none is open. */
  answerConfirm(agreed: boolean): void {
    this.#confirmAnswers.answer(agreed);
  }

  /**
   * The user answers the oldest open `askProof`, or the next one when none is open.
   *
   * @param entry `null`: the user cancels
   */
  answerProof(entry: ProofEntry | null): void {
    this.#proofAnswers.answer(entry);
  }

  notify(n: NotificationSpec): FakeNotification {
    checkHostArgument('notify', n);
    const notification = new FakeNotification(n);
    this.#notifications.push(notification);
    return notification;
  }

  async confirm(req: ConfirmRequest): Promise<boolean> {
    checkHostArgument('confirm', req);
    this.#confirms.push(req);
    return this.#confirmAnswers.ask();
  }

  askProof(req: ProofRequest): Promise<ProofEntry | null> {
    this.#proofs.push(req);
    return this.#proofAnswers.ask();
  }

  can(address: string, op: Op): boolean {
    return this.#access.get(accessKey(address, op)) ?? true;
  }

  t(text: LocalizedText): string {
    return resolveText(text, [this.lang]);
  }
}

function accessKey(address: string, op: Op): string {
  return `${op} ${address}`;
}
