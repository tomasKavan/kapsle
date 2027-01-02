/** Why the `inspector` extension refuses a request for client data (34 §5). */
export interface InspectorError {
  readonly kind: 'inspector';
  /** `no-user` only ever means that there is no auth extension: it raises a banner (34-02-01 §7). */
  readonly code: 'no-user' | 'limit-exceeded' | 'invalid-instance';
  /** Of `invalid-instance`: names the instance. */
  readonly detail?: string;
}
