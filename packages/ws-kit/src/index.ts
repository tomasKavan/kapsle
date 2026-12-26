/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/ws-kit';

export { createSessionHost } from './create-session-host.js';
export type { HostedExtension } from './hosted-extension.js';
export type { Session } from './session.js';
export type { SessionHost } from './session-host.js';
export type { SessionHostOptions } from './session-host-options.js';
export type { Upgrade } from './upgrade.js';
export type { WireConnection } from './wire-connection.js';
export { ws } from './ws.js';
export type { WsExtension } from './ws-extension.js';
export type { WsKit } from './ws-kit.js';
export type { WsRefusal } from './ws-refusal.js';
