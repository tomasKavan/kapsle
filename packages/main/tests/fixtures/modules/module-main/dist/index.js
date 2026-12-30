// Stands in for the `main` driver, which `main` always spawns (03 §2.1).
const idle = () => Promise.resolve();

export default ({ Values }) => ({
  meta: { label: { en: 'Main' } },
  config: Values.struct({}),
  isConfigEqual: () => true,
  createInstance: () => ({ configure: idle, start: idle, drain: idle, stop: idle }),
});
