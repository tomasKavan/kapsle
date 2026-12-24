// A module whose config holds `Values.plugin`s of a nestable kind (02 §10.1): as members, inside an
// array, a record and a union, and as a `default` whose config the nested rule rejects.
const idle = () => Promise.resolve();

export default ({ Values }) => ({
  meta: { label: { en: 'Nested' } },
  config: Values.struct({
    part: Values.plugin('fixture-part'),
    extra: Values.optional(Values.plugin('fixture-part')),
    peers: Values.optional(Values.array(Values.string())),
    list: Values.optional(Values.array(Values.plugin('fixture-part'))),
    named: Values.optional(Values.record(Values.plugin('fixture-part'))),
    choice: Values.optional(
      Values.union('mode', {
        chosen: Values.struct({ part: Values.plugin('fixture-part') }),
        preset: Values.struct({
          part: Values.plugin('fixture-part', {
            default: { use: 'linking-part', config: { unitId: 13 } },
          }),
        }),
      }),
    ),
  }),
  declaredLinks: (config) => ({ drivers: config.peers ?? [] }),
  isConfigEqual: () => false,
  createInstance: () => ({ configure: idle, start: idle, drain: idle, stop: idle }),
});
