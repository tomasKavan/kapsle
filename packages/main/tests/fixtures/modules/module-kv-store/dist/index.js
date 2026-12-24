// Stands in for `kv-store`, which every merged config has (02 §5).
const idle = () => Promise.resolve();

export default ({ Values }) => ({
  meta: { label: { en: 'KV store' } },
  config: Values.struct({ path: Values.optional(Values.string()) }),
  declaredResources: (config) => (config.path === undefined ? [] : [`file:${config.path}`]),
  isConfigEqual: () => false,
  createInstance: () => ({ configure: idle, start: idle, drain: idle, stop: idle }),
});
