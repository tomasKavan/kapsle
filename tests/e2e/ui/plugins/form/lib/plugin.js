/** An app with forms from a schema (34-02-02 §9.3). It has no styles of its own. */
export const form = () => ({
  meta: { label: { en: 'Form' } },
  module: './lib/browser/entry.js',
  app: { instances: 'fixed', menu: { icon: 'grid' } },
});

const ROOMS = [
  { id: 'hall', label: { en: 'Hall', cs: 'Hala' }, path: 'Ground' },
  { id: 'attic', label: { en: 'Attic', cs: 'Podkroví' }, path: 'Top' },
];

/** A driver that only lists the choices of the ref `acme.room` (09 §3.13). */
export const rooms = ({ Values, driverKit }) => ({
  meta: { label: { en: 'Rooms' } },
  config: Values.struct({}),
  isConfigEqual: () => true,
  createInstance: (ctx) => {
    const kit = driverKit.create(ctx);
    const nothing = () => Promise.resolve();
    return {
      configure: nothing,
      start: () => {
        kit.registerRefType('acme.room', { list: () => Promise.resolve(ROOMS) });
        kit.attach();
        return Promise.resolve();
      },
      reload: nothing,
      drain: nothing,
      stop: nothing,
    };
  },
});
