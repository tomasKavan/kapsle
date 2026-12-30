// A driver that resolves a plugin of a `keptOutside` kind in its own process (04 §6.2), as the home
// driver does. `configure` rejects when that fails, and logs the plugin's label when it does not.
const idle = () => Promise.resolve();

export default ({ Values }) => ({
  meta: { label: { en: 'Module outside' } },
  config: Values.struct({}),
  isConfigEqual: () => true,
  createInstance: ({ log, plugins }) => ({
    configure: async () => {
      const part = await plugins.resolve('fixture-outside', 'outside-part');
      log.info('resolved', { label: part.meta.label.en });
    },
    start: idle,
    drain: idle,
    stop: idle,
  }),
});
