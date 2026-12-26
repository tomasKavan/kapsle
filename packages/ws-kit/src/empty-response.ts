import type { ServerResponse } from 'node:http';

/** Answers with `status` and no body. */
export function emptyResponse(
  res: ServerResponse,
  status: number,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { ...headers, 'content-length': '0' }).end();
}
