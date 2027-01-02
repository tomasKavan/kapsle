import type {
  InspectorAppModule,
  InspectorConfigModule,
  InspectorDriverModule,
  InspectorExtensionModule,
} from '@kapsle/ui-sdk';
import { z } from 'zod';

import { checkedAs } from './checked-as.js';
import { localizedText, valueSchema } from './value-formats.js';

const aFunction = z.custom<() => unknown>((value) => typeof value === 'function', 'not a function');

const route: z.ZodType = z.object({
  path: z.string(),
  name: z.string().optional(),
  component: aFunction,
  children: z.lazy(() => z.array(route)).optional(),
});

const withRoutes = z.object({ routes: z.array(route), background: aFunction.optional() });

const settingItem = z.object({
  key: z.string(),
  label: localizedText,
  type: valueSchema,
  default: z.custom((value) => value !== undefined, 'missing'),
  apply: aFunction,
});

/** What the browser module of each kind default-exports (34-02-03 §4). */
export const moduleShapes: {
  readonly app: z.ZodType<InspectorAppModule>;
  readonly driver: z.ZodType<InspectorDriverModule>;
  readonly config: z.ZodType<InspectorConfigModule>;
  readonly extension: z.ZodType<InspectorExtensionModule>;
} = {
  app: checkedAs(withRoutes),
  driver: checkedAs(withRoutes),
  config: checkedAs(z.object({ component: aFunction })),
  extension: checkedAs(
    z.object({
      hello: aFunction.optional(),
      onControl: aFunction.optional(),
      onClose: aFunction.optional(),
      proof: aFunction.optional(),
      slots: z
        .object({ user: aFunction.optional(), settings: z.array(settingItem).optional() })
        .optional(),
    }),
  ),
};
