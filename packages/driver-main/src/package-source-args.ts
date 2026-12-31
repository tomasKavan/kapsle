import { RejectedPayload } from '@kapsle/driver-kit';
import type { PackageSource } from '@kapsle/plugin-stage';

/** The decoded arguments of `inspectPackage` and `installPackage` (03 §2.4). */
export interface PackageSourceArgs {
  /** `PackageSource` has no tag, so its value type cannot say "exactly one of the two". */
  readonly source: {
    readonly npm?: {
      readonly name: string;
      readonly version?: string;
      readonly integrity?: string;
    };
    readonly tarball?: Uint8Array;
  };
}

/** Throws `RejectedPayload` when the source has neither `npm` nor `tarball`, or both. */
export function toPackageSource({ source: { npm, tarball } }: PackageSourceArgs): PackageSource {
  if (npm !== undefined && tarball === undefined) return { npm };
  if (tarball !== undefined && npm === undefined) return { tarball };
  throw new RejectedPayload('source: expected either `npm` or `tarball`');
}
