// A valid module (02 §10.1): a required `name`, a defaulted `port` and two rules.
// `peers` are its declared links, `resource` its declared resource, `key` holds bytes.
const idle = () => Promise.resolve();
const broken = (rule, path) => ({ path, code: 'rule', rule, message: { en: rule } });

export default ({ Values }) => ({
  meta: { label: { en: 'Module OK' } },
  config: Values.struct({
    name: Values.string(),
    port: Values.uint16({ min: 1, default: 502 }),
    peers: Values.optional(Values.array(Values.string())),
    resource: Values.optional(Values.string()),
    key: Values.optional(Values.bytes()),
    // two configs are equal when their `marker` is (02 §10.5)
    marker: Values.optional(Values.string()),
  }),
  rules: (config) => [
    ...(config.name === 'forbidden' ? [broken('name-forbidden', ['name'])] : []),
    // only the decoded config has the default port
    ...(config.name === 'default-port' && config.port === 502
      ? [broken('default-port', ['port'])]
      : []),
  ],
  declaredLinks: (config) => ({ drivers: config.peers ?? [] }),
  declaredResources: (config) => (config.resource === undefined ? [] : [config.resource]),
  isConfigEqual: (prev, next) => prev.marker === next.marker,
  createInstance: () => ({ configure: idle, start: idle, drain: idle, stop: idle }),
});
