// A driver with `sensitive` members, plain, nested and in an array item (03 §4).
export default ({ Values }) => {
  const secret = () => Values.optional(Values.string({ sensitive: true }));
  return {
    meta: { label: { en: 'Module with secrets' } },
    config: Values.struct({
      host: Values.string({ default: '10.0.0.1' }),
      password: secret(),
      net: Values.optional(Values.struct({ password: secret() })),
      list: Values.optional(Values.array(Values.struct({ password: secret() }))),
    }),
    isConfigEqual: (prev, next) => JSON.stringify(prev) === JSON.stringify(next),
    createInstance: () => {
      throw new Error('the cases run no instance');
    },
  };
};
