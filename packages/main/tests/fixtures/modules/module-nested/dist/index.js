// A module whose config holds `Values.plugin`s of a nestable kind (02 §10.1).
const idle = () => Promise.resolve();

export default ({ Values }) => ({
  meta: { label: { en: 'Nested' } },
  config: Values.struct({
    part: Values.plugin('fixture-part'),
    extra: Values.optional(Values.plugin('fixture-part')),
    peers: Values.optional(Values.array(Values.string())),
  }),
  declaredLinks: (config) => ({ drivers: config.peers ?? [] }),
  isConfigEqual: () => false,
  createInstance: () => ({ configure: idle, start: idle, drain: idle, stop: idle }),
});
