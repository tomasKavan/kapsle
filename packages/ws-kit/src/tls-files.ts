/** The PEM files of a listener with TLS (29 §9). */
export interface TlsFiles {
  readonly certFile: string;
  readonly keyFile: string;
}
