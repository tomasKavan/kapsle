import { posix } from 'node:path';

import type { KindDefinition, LocalizedText, PluginMeta, ValueType } from '@kapsle/module-sdk';
import type {
  InspectorAppDescriptor,
  InspectorConfigDescriptor,
  InspectorPluginDescriptor,
} from '@kapsle/ui-sdk/descriptor';
import { z } from 'zod';

const localizedText: z.ZodType<LocalizedText> = z.union([
  z.string(),
  z.object({ en: z.string() }).catchall(z.string()),
]);

const meta: z.ZodType<PluginMeta> = z.object({
  label: localizedText,
  description: z.exactOptional(localizedText),
  helpMd: z.exactOptional(localizedText),
  docsUrl: z.exactOptional(z.string()),
});

const func = z.custom((value) => typeof value === 'function');
const valueTypeShape = z.object({
  codec: z.object({ decode: func, encode: func, validate: func }),
  schema: z.looseObject({}),
});
/** Duck-typed: a plugin holds no code of the host (04 §5.1). */
const valueType = z.custom<ValueType<unknown>>(
  (value) => valueTypeShape.safeParse(value).success,
  'must be a ValueType',
);

/** A path with a leading slash, or with a scheme or a drive: `https:`, `file:`, `C:`. */
const ABSOLUTE = /^(?:[\\/]|[a-z][a-z\d+.-]*:)/i;

/** A file inside the package, relative to its root (04 §5.1). */
const fileOf = (extension: '.js' | '.css'): z.ZodType<string> =>
  z
    .string()
    .refine(
      (path) =>
        !ABSOLUTE.test(path) && !path.split(/[\\/]/).includes('..') && path.endsWith(extension),
      `must be a relative path without \`..\` that ends in ${extension}`,
    )
    // its whole directory is served (34-02-03 §7)
    .refine(
      (path) => posix.dirname(posix.normalize(path)) !== '.',
      'must not be directly in the package root',
    );

const absent = z.exactOptional(z.never());
const target = z.string().min(1);
const files = { meta, module: fileOf('.js'), styles: z.exactOptional(z.array(fileOf('.css'))) };

const targetDescriptor: z.ZodType<InspectorPluginDescriptor> = z.object({
  ...files,
  for: target,
  forKind: absent,
});

const configDescriptor: z.ZodType<InspectorConfigDescriptor> = z.object({
  ...files,
  for: target,
  forKind: z.enum(['driver', 'api', 'inspector-app', 'ws-extension']),
});

const menu = z.object({ label: z.exactOptional(localizedText), icon: z.string().min(1) });

const appDescriptor: z.ZodType<InspectorAppDescriptor> = z.object({
  ...files,
  for: absent,
  forKind: absent,
  app: z.discriminatedUnion('instances', [
    z.object({ instances: z.literal('fixed'), config: absent, menu }),
    z.object({ instances: z.enum(['single', 'multi']), config: valueType, menu }),
  ]),
});

function assertDescriptor<T>(mod: unknown, schema: z.ZodType<T>, plugin: string): asserts mod is T {
  const { error } = schema.safeParse(mod);
  if (error === undefined) return;
  const reasons = error.issues.map(({ path, message }) =>
    path.length === 0 ? message : `\`${path.join('.')}\`: ${message}`,
  );
  throw new Error(`${plugin}: not a valid descriptor: ${reasons.join('; ')}`);
}

function guardOf<T>(kind: string, schema: z.ZodType<T>): (mod: unknown, id: string) => T {
  return (mod, id) => {
    assertDescriptor(mod, schema, `${kind} "${id}"`);
    return mod;
  };
}

/** The `inspector-driver` kind. Its guard throws on a descriptor 34-02-03 §3 refuses. */
export const inspectorDriverKind: KindDefinition<InspectorPluginDescriptor> = {
  kind: 'inspector-driver',
  meta: { label: { en: 'Inspector driver view' } },
  guard: guardOf('inspector-driver', targetDescriptor),
};

/**
 * The `inspector-app` kind. Its guard throws on a descriptor 34-02-03 §3 refuses. `describe` gives
 * the form `config` of an app that is not `fixed`.
 */
export const inspectorAppKind: KindDefinition<InspectorAppDescriptor> = {
  kind: 'inspector-app',
  meta: { label: { en: 'Inspector app' } },
  guard: guardOf('inspector-app', appDescriptor),
  forms: ({ app }) => (app.config === undefined ? {} : { config: app.config.schema }),
};

/** The `inspector-config` kind. Its guard throws on a descriptor 34-02-03 §3 refuses. */
export const inspectorConfigKind: KindDefinition<InspectorConfigDescriptor> = {
  kind: 'inspector-config',
  meta: { label: { en: 'Inspector config editor' } },
  guard: guardOf('inspector-config', configDescriptor),
};

/** The `inspector-extension` kind. Its guard throws on a descriptor 34-02-03 §3 refuses. */
export const inspectorExtensionKind: KindDefinition<InspectorPluginDescriptor> = {
  kind: 'inspector-extension',
  meta: { label: { en: 'Inspector extension' } },
  guard: guardOf('inspector-extension', targetDescriptor),
};
