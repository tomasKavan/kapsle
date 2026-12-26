// An instance that uses its links, for the E2E cases of the daemon (05 §13). `peers` are its
// declared links as a driver; an api gets its links from the config entry.
import { appendFileSync } from 'node:fs';

/**
 * Appends one JSON line per event to the file `events`: each lifecycle call, the `links` at
 * `start` and each `link` change. For each of `targets`, once the link is up, it records the
 * answers to `info` and `origin`. For each of `follow` it records every `value` of `di.01` and,
 * after the first one, asks the driver to emit `from-<name>`. As a driver it answers `info`,
 * `origin`, `emit`, and `initial` for any other tail. It reloads in place.
 */
function probeInstance(ctx) {
  let config = {};
  let replies = 0;

  const record = (event, extra = {}) => {
    appendFileSync(config.events, `${JSON.stringify({ event, name: config.name, ...extra })}\n`);
  };
  const run = async (method) => {
    record(method);
    record(`${method}:done`);
  };

  const answer = (req) => {
    const tail = req.address.slice(req.address.indexOf(':') + 1);
    const reply = (body) => {
      replies += 1;
      return Promise.resolve({ v: 1, id: `probe-${replies}`, re: req.id, ok: true, body });
    };
    if (tail === 'info') return reply({ pid: process.pid });
    if (tail === 'origin') return reply({ ...req.origin });
    if (tail === 'emit') {
      ctx.messaging.emit('di.01', req.payload);
      return reply(null);
    }
    return reply('initial');
  };

  // Asks until the driver is ready. A dropped link ends it; the next `up` asks again.
  const ask = async (event, target) => {
    let res = await ctx.messaging.get(`${target}:${event}`);
    while (!res.ok && res.error.kind === 'not-ready') {
      await ctx.clock.sleep(20);
      res = await ctx.messaging.get(`${target}:${event}`);
    }
    if (res.ok) record(event, { target, ok: true, body: res.body });
  };

  const linked = (driver, up) => {
    record('link', { driver, up });
    if (!up || !(config.targets ?? []).includes(driver)) return;
    void ask('info', driver);
    void ask('origin', driver);
  };

  const follow = (target) => {
    let asked = false;
    ctx.messaging.subscribe(`${target}:di.01`, (event) => {
      record('value', { value: event.value });
      if (asked) return;
      asked = true;
      void ctx.messaging.call(`${target}:emit`, `from-${config.name}`);
    });
  };

  return {
    async configure(next) {
      config = next;
      ctx.messaging.onRequest(answer);
      ctx.messaging.onLink(linked);
      await run('configure');
    },
    reload(next) {
      config = next;
      return run('reload');
    },
    async start() {
      record('links', { links: ctx.messaging.links() });
      for (const target of config.follow ?? []) follow(target);
      await run('start');
    },
    drain: () => run('drain'),
    stop: () => run('stop'),
  };
}

export default ({ Values }) => ({
  meta: { label: { en: 'Module probe' } },
  config: Values.struct({
    name: Values.string(),
    events: Values.string(),
    peers: Values.optional(Values.array(Values.string())),
    targets: Values.optional(Values.array(Values.string())),
    follow: Values.optional(Values.array(Values.string())),
  }),
  declaredLinks: (config) => ({ drivers: config.peers ?? [] }),
  isConfigEqual: (prev, next) => JSON.stringify(prev) === JSON.stringify(next),
  createInstance: probeInstance,
});
