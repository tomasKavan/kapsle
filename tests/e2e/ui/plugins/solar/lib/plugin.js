/** The running example of 34-02-03 §3, and a fixed app. */
export const solarBoard = ({ Values }) => ({
  meta: { label: { en: 'Solar board' } },
  module: './lib/board/entry.js',
  styles: ['./lib/board/entry.css'],
  app: {
    instances: 'multi',
    config: Values.struct({ peakKw: Values.float32({ label: 'Peak power', unit: 'kW' }) }),
    menu: { label: { en: 'Solar' }, icon: 'sun' },
  },
});

export const status = () => ({
  meta: { label: { en: 'Status' } },
  module: './lib/status/entry.js',
  app: { instances: 'fixed', menu: { icon: 'gear' } },
});
