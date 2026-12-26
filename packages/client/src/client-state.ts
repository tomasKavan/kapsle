/** Where a session stands (33 §3.1). `connecting` lasts until the first server hello. */
export type ClientState = 'connecting' | 'open' | 'reconnecting' | 'closed';
