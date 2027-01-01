import type { WsExtensionPlugin } from '@kapsle/ws-kit';

import type { InspectorConfig } from './inspector-config.js';
import { createInspector } from './inspector.js';

/** The `inspector` WS extension: the Inspector and its plugins over HTTP (34 §2). */
export const inspectorPlugin: WsExtensionPlugin<InspectorConfig> = ({ Values }) => ({
  meta: { label: { en: 'Inspector' } },
  config: Values.struct({}),
  create: createInspector,
});
