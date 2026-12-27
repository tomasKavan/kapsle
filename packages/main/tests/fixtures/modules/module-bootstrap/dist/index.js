// Stands in for the `bootstrap` api, with the value type of its config (03 §6.1).
import { isDeepStrictEqual } from 'node:util';

const idle = () => Promise.resolve();

export default ({ Values }) => ({
  meta: { label: { en: 'Bootstrap' } },
  config: Values.struct({
    enabled: Values.string({ enumValues: ['auto', 'always'] }),
    listen: Values.struct({
      host: Values.string({ default: '0.0.0.0' }),
      port: Values.uint16({ min: 1, default: 8088 }),
    }),
  }),
  isConfigEqual: isDeepStrictEqual,
  createInstance: () => ({ configure: idle, start: idle, drain: idle, stop: idle }),
});
