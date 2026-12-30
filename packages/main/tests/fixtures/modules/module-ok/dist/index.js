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
 * `info`, `logFile`, `emit`, `fatal` and any value by `GET`; `logFile` answers `ctx.daemonLogFile()`
 * as `createInstance` saw it and as it is now. `identity` records `ctx.id` and `ctx.type`.
 * `hooks` says which of `prepareReload` and `reload` the instance has (absent: neither). Both
 * record the config they got and the links of then; `failAt` and `hangAt` of the current config
 * govern `prepareReload`, those of the new one `reload`. `watchLinks` records each `onLink`, with
 * `private` of the link then, and in `configure` the links as `createInstance` saw them.
 * `follow` subscribes `di.01` of that driver and records each value. `watchStateDir` records in
 * `configure` `ctx.stateDir` as `createInstance` saw it and as it is then; `watchConfigDir` does
 * the same for `ctx.configDir`.
 */
function mockInstance(ctx) {
  const instance = randomUUID();
  let config = {};
  let failed = 0;
  let replies = 0;
  let value = 'initial';
  // a throw is part of the answer, so that it fails the case that asks and no other
  const logFile = () => {
    try {
      return ctx.daemonLogFile() ?? null;
    } catch (error) {
      return { threw: error.message };
    }
  };
  const logFileAtCreate = logFile();
  const stateDir = () => {
    try {
      return ctx.stateDir;
    } catch (error) {
      return { threw: error.message };
    }
  };
  const stateDirAtCreate = stateDir();
  const configDir = () => {
    try {
      return ctx.configDir;
    } catch (error) {
      return { threw: error.message };
    }
  };
  const configDirAtCreate = configDir();
  const ownLinks = () =>
    ctx.messaging.links().map((link) => ({ driver: link.driver, private: link.private }));
  const linksAtCreate = ownLinks();

  const record = (event, extra = {}) => {
    if (config.events === undefined) return;
    appendFileSync(config.events, `${JSON.stringify({ event, instance, pid: process.pid, threadId, ...extra })}\n`);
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

  const summary = ({ name, port, key }) => ({
    name,
    port,
    key: key instanceof Uint8Array ? [...key] : null,
  });
  const reloadData = (next) => ({
    config: summary(next),
    links: ctx.messaging
      .links()
      .map((link) => link.driver)
      .sort(),
  });
  const prepareReload = (next) => run('prepareReload', reloadData(next));
  const reload = (next) => {
    config = next;
    return run('reload', reloadData(next));
  };

  const answer = (req) => {
    const tail = req.address.slice(req.address.indexOf(':') + 1);
    const reply = (body) => {
      replies += 1;
      return Promise.resolve({ v: 1, id: `mock-${replies}`, re: req.id, ok: true, body });
    };
    if (tail === 'info') return reply({ pid: process.pid, threadId, instance });
    if (tail === 'logFile') return reply({ atCreate: logFileAtCreate, now: logFile() });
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
      if (config.hooks === 'both' || config.hooks === 'prepare') this.prepareReload = prepareReload;
      if (config.hooks === 'both' || config.hooks === 'reload') this.reload = reload;
      if (config.watchLinks) {
        record('links', { atCreate: linksAtCreate });
        ctx.messaging.onLink((driver, up) => {
          const own = ownLinks().find((link) => link.driver === driver);
          record('link', { driver, up, private: own?.private });
        });
      }
      if (config.follow !== undefined) {
        ctx.messaging.subscribe(`${config.follow}:di.01`, (event) => {
          record('value', { value: event.value });
        });
      }
      ctx.messaging.onRequest(answer);
      ctx.log.info('mock configure', { name: config.name });
      const own = await ctx.plugins.resolve('driver', 'module-ok');
      if (config.identity) record('identity', { id: ctx.id, type: ctx.type });
      if (config.watchStateDir) {
        record('stateDir', { atCreate: stateDirAtCreate, now: stateDir() });
      }
      if (config.watchConfigDir) {
        record('configDir', { atCreate: configDirAtCreate, now: configDir() });
      }
      await run('configure', {
        config: summary(config),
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
    failAt: Values.optional(
      Values.string({ enumValues: ['configure', 'start', 'prepareReload', 'reload'] }),
    ),
    failCount: Values.optional(Values.uint16()),
    delayMs: Values.optional(Values.uint32()),
    hangAt: Values.optional(
      Values.string({ enumValues: ['drain', 'stop', 'prepareReload', 'reload'] }),
    ),
    fatalAt: Values.optional(Values.string({ enumValues: ['drain'] })),
    identity: Values.optional(Values.bool()),
    hooks: Values.optional(Values.string({ enumValues: ['both', 'reload', 'prepare'] })),
    watchLinks: Values.optional(Values.bool()),
    follow: Values.optional(Values.string()),
    watchStateDir: Values.optional(Values.bool()),
    watchConfigDir: Values.optional(Values.bool()),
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
