import type { ExtensionContext, WsExtension } from '@kapsle/ws-kit';

/**
 * The `inspector` extension: serves the SPA and its plugins (34 §2).
 *
 * Its own package is where `ctx.plugins` locates `ws-extension` `inspector`. There it reads the
 * built SPA, `dist/spa/` and `dist/spa-build.json`, and the packages beside it are the built-in
 * ones (34-02-03 §7).
 */
export function createInspector(ctx: ExtensionContext): WsExtension {
  throw new Error(`NotImplemented: the inspector extension of api ${ctx.api.id}`);
}
