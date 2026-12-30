import { Values, type ValueType } from '@kapsle/module-sdk';

/** `PluginDescription` as `describe` answers it (04 §6.2). */
export const pluginDescriptionValue: ValueType<unknown> = Values.struct({
  meta: Values.struct({
    label: Values.text(),
    description: Values.optional(Values.text()),
    helpMd: Values.optional(Values.text()),
    docsUrl: Values.optional(Values.string()),
  }),
  forms: Values.record(Values.schema()),
});
