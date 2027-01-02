/** Two fixed apps: the views of one throw, each at another moment; the other one works. */
const app = (label, directory, icon) => () => ({
  meta: { label: { en: label } },
  module: `./lib/${directory}/entry.js`,
  app: { instances: 'fixed', menu: { icon } },
});

export const views = app('Faulty', 'views', 'board');
export const garden = app('Garden', 'garden', 'sun');
