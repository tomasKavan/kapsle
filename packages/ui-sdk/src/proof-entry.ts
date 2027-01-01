/** What the user picked and entered in the host's proof prompt (34-02-03 §5). */
export type ProofEntry =
  | { readonly kind: 'uv' | 'ack' }
  | { readonly kind: 'pin'; readonly pin: string }
  | { readonly kind: 'password'; readonly password: string };
