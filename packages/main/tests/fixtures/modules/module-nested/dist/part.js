// A nestable plugin that declares links and resources, has a rule and a sensitive member, and may
// hold another part.
export default ({ Values }) => ({
  meta: { label: { en: 'Linking part' } },
  config: Values.struct({
    unitId: Values.uint8({ min: 1, default: 1 }),
    peer: Values.optional(Values.string()),
    resource: Values.optional(Values.string()),
    pin: Values.optional(Values.string({ sensitive: true })),
    child: Values.optional(Values.plugin('fixture-part')),
  }),
  rules: (config) =>
    config.unitId === 13
      ? [{ path: ['unitId'], code: 'rule', rule: 'unit-13', message: { en: 'unit-13' } }]
      : [],
  declaredLinks: (config) => ({ drivers: config.peer === undefined ? [] : [config.peer] }),
  declaredResources: (config) => (config.resource === undefined ? [] : [config.resource]),
});
