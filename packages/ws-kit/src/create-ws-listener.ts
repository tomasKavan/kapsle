/* eslint-disable @typescript-eslint/no-unused-vars -- a stub until the build stage */
import type { WsListenerDeps } from './ws-listener-deps.js';
import type { WsListenerOptions } from './ws-listener-options.js';
import type { WsListener } from './ws-listener.js';

/**
 * Builds the listener of an api and its session host, at its start. Opens nothing until `start`.
 *
 * @throws Error when two extensions claim one control type (33 §7), or two routes claim one path
 *   (33 §8)
 */
export function createWsListener(_options: WsListenerOptions, _deps?: WsListenerDeps): WsListener {
  throw new Error('NotImplemented: createWsListener');
}
