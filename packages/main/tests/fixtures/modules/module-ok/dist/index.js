// A valid module (02 §10.1): a required `name`, a defaulted `port` and two rules.
// `peers` are its declared links, `resource` its declared resource, `key` holds bytes.
// Its instance is the mock of 02 §10.2.
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { threadId } from 'node:worker_threads';

const broken = (rule, path) => ({ path, code: 'rule', rule, message: { en: rule } });
const never = () => new Promise(() => {});

/**
 * Appends one JSON line per lifecycle call to the file `events`. `failAt` rejects that method,
 * `failCount` times (absent: always). `delayMs` delays every method on `ctx.clock`. `hangAt` never
 * answers. `fatalAt` calls `ctx.reportFatal` in that method. As a driver it serves the tails
 * `info`, `emit`, `fatal` and any value by `GET`. `identity` records `ctx.id` and `ctx.type`.
 */
function mockInstance(ctx) {
  const instance = randomUUID();
  let config = {};
  let failed = 0;
  let replies = 0;
  let value = 'initial';

  const record = (event, extra = {}) => {
    if (config.events === undefined) return;
    appendFileSync(config.events, `${JSON.stringify({ event, instance, ...extra })}\n`);
  };

  const run = async (method, extra) => {
    record(method, extra);
    if (config.fatalAt === method) ctx.reportFatal('mock fatal');
    if (config.hangAt === method) await never();
    if (config.delayMs !== undefined) await ctx.clock.sleep(config.delayMs);
    if (config.failAt === method && failed < (config.failCount ?? Infinity)) {
      failed += 1;
      const error = new Error(`mock ${method} failure`);
      ctx.log.error('mock failed', error);
      throw error;
    }
    record(`${method}:done`);
  };

  const answer = (req) => {
    const tail = req.address.slice(req.address.indexOf(':') + 1);
    const reply = (body) => {
      replies += 1;
      return Promise.resolve({ v: 1, id: `mock-${replies}`, re: req.id, ok: true, body });
    };
    if (tail === 'info') return reply({ pid: process.pid, threadId, instance });
    if (tail === 'emit') {
      value = req.payload;
      ctx.messaging.emit('di.01', value);
      return reply(null);
    }
    if (tail === 'fatal') {
      // after the reply
      setImmediate(() => ctx.reportFatal('mock fatal'));
      return reply(null);
    }
    return reply(value);
  };

  return {
    async configure(next) {
      config = next;
      ctx.messaging.onRequest(answer);
      ctx.log.info('mock configure', { name: config.name });
      const own = await ctx.plugins.resolve('driver', 'module-ok');
      if (config.identity) record('identity', { id: ctx.id, type: ctx.type });
      await run('configure', {
        config: {
          name: config.name,
          port: config.port,
          key: config.key instanceof Uint8Array ? [...config.key] : null,
        },
        ctx: {
          log: typeof ctx.log.child,
          clock: typeof ctx.clock.now(),
          calendar: ctx.calendar.now() instanceof Date,
          messaging: typeof ctx.messaging.subscribe,
          plugins: own.meta.label,
          reportFatal: typeof ctx.reportFatal,
        },
      });
    },
    start: () => run('start'),
    drain: () => run('drain'),
    stop: () => run('stop'),
  };
}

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
    // the knobs of the mock instance (02 §10.2)
    events: Values.optional(Values.string()),
    failAt: Values.optional(Values.string({ enumValues: ['configure', 'start'] })),
    failCount: Values.optional(Values.uint16()),
    delayMs: Values.optional(Values.uint32()),
    hangAt: Values.optional(Values.string({ enumValues: ['drain', 'stop'] })),
    fatalAt: Values.optional(Values.string({ enumValues: ['drain'] })),
    identity: Values.optional(Values.bool()),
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
  createInstance: mockInstance,
});
