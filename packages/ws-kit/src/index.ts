/**
 * This package's own npm name.
 *
 * A placeholder so the package has a real export, a real declaration and a
 * resolvable entrypoint before any implementation lands. Delete it with the
 * first real export.
 */
export const packageName: string = '@kapsle/ws-kit';

export { createSessionHost } from './create-session-host.js';
export { createWsListener } from './create-ws-listener.js';
export type { HostedExtension } from './hosted-extension.js';
export type { HttpRoute } from './http-route.js';
export type { IntrospectCtx } from './introspect-ctx.js';
export type { ListenOptions } from './listen-options.js';
export type { MdnsAdvertiser } from './mdns-advertiser.js';
export type { RequestCtx } from './request-ctx.js';
export type { ResponseCtx } from './response-ctx.js';
export type { TlsFiles } from './tls-files.js';
export type { WsListener } from './ws-listener.js';
export type { WsListenerDeps } from './ws-listener-deps.js';
export type { WsListenerOptions } from './ws-listener-options.js';
export type { Session } from './session.js';
export type { SessionHost } from './session-host.js';
export type { SessionHostOptions } from './session-host-options.js';
export type { Upgrade } from './upgrade.js';
export type { WireConnection } from './wire-connection.js';
export { ws } from './ws.js';
export type { WsExtension } from './ws-extension.js';
export type { WsKit } from './ws-kit.js';
export type { WsRefusal } from './ws-refusal.js';
