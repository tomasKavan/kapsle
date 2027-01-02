/** An app that shows each component of `@kapsle/ui-sdk` (34-02-02 §9). It has no styles of its own. */
export const kit = () => ({
  meta: { label: { en: 'Kit' } },
  module: './lib/browser/entry.js',
  app: { instances: 'fixed', menu: { icon: 'grid' } },
});
