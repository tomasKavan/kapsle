import type { LineTransportConfig } from './line-transport-config.js';

/** What a line holds on the box: `serial:<path>` or `tcp:<host>:<port>` (02 §9). */
export function lineResources(config: LineTransportConfig): readonly string[] {
  switch (config.kind) {
    case 'serial':
      return [`serial:${config.path}`];
    case 'tcp':
      return [`tcp:${config.host}:${String(config.port)}`];
  }
}
