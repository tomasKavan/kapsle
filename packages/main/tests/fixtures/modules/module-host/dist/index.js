// The `driver` and `api` kinds of 02 §6, standing in for those of `module-sdk`.
const isModuleDescriptor = (x) =>
  typeof x === 'object' &&
  x !== null &&
  x.meta?.label !== undefined &&
  typeof x.config?.codec?.decode === 'function' &&
  typeof x.config?.schema === 'object' &&
  typeof x.isConfigEqual === 'function' &&
  typeof x.createInstance === 'function';

const kind = (name) => ({
  kind: name,
  meta: { label: { en: name } },
  guard(mod, id) {
    if (!isModuleDescriptor(mod)) throw new Error(`${name} "${id}": not a valid ModuleDescriptor`);
    return mod;
  },
});

export const driverKind = kind('driver');
export const apiKind = kind('api');
