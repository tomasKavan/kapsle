// Shows what `ctx.mainControl` gives an instance (02 §8, 03 §2.2), as a driver or an api.
import { appendFileSync } from 'node:fs';

/**
 * Appends JSON lines to the file `events`. `configure` writes `control`: the name and whether the
 * instance has `ctx.mainControl`. An instance with it then writes `snapshot` and, at each
 * `onChange`, `change`. `start` makes the `calls` one after another and does not wait for them:
 * `reload`, `restartDaemon`, `restart <key>`, or `validate` and `apply` of `candidate` (the latter
 * on `baseRevision`), each writing `answer`, with the `result` if there is one, or `refused`.
 * With `throws`, an `onChange` callback that throws is registered before the one that writes.
 * An instance without `ctx.mainControl` writes only `control`. No lifecycle call is recorded.
 */
function controlInstance(ctx) {
  const control = ctx.mainControl;
  let config = {};

  const record = (event, extra) => {
    if (config.events === undefined) return;
    appendFileSync(config.events, `${JSON.stringify({ event, ...extra })}\n`);
  };

  // `dates`: `since` of every instance has arrived as a `Date`
  const summary = ({ config: { mode, revision }, instances, plugins, nested, unmoved }) => ({
    unmoved,
    nested,
    mode,
    revision,
    keys: instances.map(({ key }) => key).sort(),
    dates: instances.every(({ since }) => since instanceof Date),
    registry: plugins.registry,
    kapsleVersion: plugins.kapsleVersion,
  });

  const make = (call) => {
    const [method, key] = call.split(' ');
    if (method === 'restart') return control.restart(key);
    if (method === 'reload') return control.reload();
    if (method === 'restartDaemon') return control.restartDaemon();
    if (method === 'validate') return control.validate(config.candidate);
    if (method === 'apply') return control.apply(config.candidate, config.baseRevision);
    return Promise.reject(new Error(`unknown call ${call}`));
  };

  const makeAll = async (calls) => {
    for (const call of calls) {
      try {
        const result = await make(call);
        record('answer', { call, result });
      } catch (error) {
        record('refused', { call, message: error.message });
      }
    }
  };

  return {
    configure(next) {
      config = next;
      record('control', { name: config.name, has: control !== undefined });
      if (control === undefined) return;
      if (config.throws === 'onChange') {
        control.onChange(() => {
          throw new Error('listener of the fixture');
        });
      }
      control.onChange((snapshot) => record('change', summary(snapshot)));
      record('snapshot', summary(control.snapshot()));
    },
    start() {
      if (control !== undefined) void makeAll(config.calls ?? []);
    },
    drain() {},
    stop() {},
  };
}

export default ({ Values }) => ({
  meta: { label: { en: 'Module control' } },
  config: Values.struct({
    name: Values.string(),
    events: Values.optional(Values.string()),
    calls: Values.optional(Values.array(Values.string())),
    throws: Values.optional(Values.string()),
    candidate: Values.optional(Values.json()),
    baseRevision: Values.optional(Values.uint32()),
  }),
  isConfigEqual: () => false,
  createInstance: controlInstance,
});
