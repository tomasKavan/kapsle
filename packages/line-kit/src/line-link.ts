/** What a link reports once it is started. */
export interface LineLinkEvents {
  onData(bytes: Uint8Array): void;
  /** The link is gone by itself; `detail` says why, for the log. */
  onLost(detail: string): void;
}

/** One open port or connection, used until it is lost or closed. */
export interface LineLink {
  /** Starts reading. Called once; no event comes before it. */
  start(events: LineLinkEvents): void;
  /** Resolves once the bytes have left the process. */
  write(bytes: Uint8Array): Promise<void>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

/** The result of one attempt to open a link. */
export type LineLinkResult =
  { readonly ok: true; readonly link: LineLink } | { readonly ok: false; readonly detail: string };
