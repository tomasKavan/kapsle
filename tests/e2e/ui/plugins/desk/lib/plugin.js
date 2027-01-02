/** Two fixed apps for the frame: one that uses all of its page, and one that sets nothing. */
const app = (label, directory, icon) => () => ({
  meta: { label: { en: label } },
  module: `./lib/${directory}/entry.js`,
  app: { instances: 'fixed', menu: { icon } },
});

export const desk = app('Desk', 'desk', 'board');
export const garden = app('Garden', 'garden', 'sun');
