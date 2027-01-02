import { checkHostArgument } from '../check-host-argument.js';
import type { PageHost } from '../page-host.js';

type Title = Parameters<PageHost['title']>[0];
type Crumbs = Parameters<PageHost['crumbs']>[0];
type Actions = Parameters<PageHost['actions']>[0];
type Banner = Parameters<PageHost['banner']>[0];

/** A `PageHost` that keeps every call, in order. The last one is what is shown. */
export class FakePage implements PageHost {
  readonly #titles: Title[] = [];
  readonly #crumbs: Crumbs[] = [];
  readonly #actions: Actions[] = [];
  readonly #banners: { readonly banner: Banner; cancelled: boolean }[] = [];

  get titleCalls(): readonly Title[] {
    return this.#titles;
  }

  get crumbsCalls(): readonly Crumbs[] {
    return this.#crumbs;
  }

  get actionsCalls(): readonly Actions[] {
    return this.#actions;
  }

  /** The cancelled ones too. */
  get banners(): readonly { readonly banner: Banner; readonly cancelled: boolean }[] {
    return this.#banners;
  }

  title(text: Title): void {
    checkHostArgument('page.title', text);
    this.#titles.push(text);
  }

  crumbs(items: Crumbs): void {
    checkHostArgument('page.crumbs', items);
    this.#crumbs.push(items);
  }

  actions(items: Actions): void {
    checkHostArgument('page.actions', items);
    this.#actions.push(items);
  }

  banner(b: Banner): { cancel(): void } {
    checkHostArgument('page.banner', b);
    const shown = { banner: b, cancelled: false };
    this.#banners.push(shown);
    return {
      cancel: () => {
        shown.cancelled = true;
      },
    };
  }
}
