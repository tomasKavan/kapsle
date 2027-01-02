/** A browser half that fails to import. Its target is the ws-extension every node has. */
export const extension = () => ({
  meta: { label: { en: 'Faulty' } },
  for: 'inspector',
  module: './lib/browser/entry.js',
});
