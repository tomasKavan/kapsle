/** This package's own npm name. */
export const packageName: string = '@kapsle/api-bootstrap';

export type { BootstrapConfig } from './config.js';
export type {
  CreateHttpServer,
  HttpHandler,
  HttpRequest,
  HttpResponse,
  HttpServer,
} from './http-server.js';
export { bootstrapPlugin, createBootstrapPlugin, type BootstrapDeps } from './plugin.js';
