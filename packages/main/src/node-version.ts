/** Whether `kapsle run` may go on with this Node, or what to tell the user. */
export type NodeVersionCheck =
  { readonly ok: true } | { readonly ok: false; readonly message: string };

/**
 * The Node check of `kapsle run` (basics/01 §3.1): 24 or newer. The message names `version`.
 *
 * @param version - as `process.versions.node` gives it, `22.11.0` say
 */
export function checkNodeVersion(version: string): NodeVersionCheck {
  // 24 is the `engines` of basics/01 §3.1.
  if (Number.parseInt(version, 10) >= 24) return { ok: true };
  return { ok: false, message: `kapsle needs Node 24 or newer, found Node ${version}` };
}
