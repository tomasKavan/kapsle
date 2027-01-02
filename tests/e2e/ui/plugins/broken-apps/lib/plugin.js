/** Good descriptors of apps whose browser modules fail in each way of 34-02-03 §11. */
const app = (label, directory) => () => ({
  meta: { label: { en: label } },
  module: `./lib/${directory}/entry.js`,
  app: { instances: 'fixed', menu: { icon: 'gear' } },
});

export const wrongExport = app('Wrong export', 'wrong-export');
export const noImport = app('No import', 'no-import');
export const noisy = app('Noisy', 'noisy');
