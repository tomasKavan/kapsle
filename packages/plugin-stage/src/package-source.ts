/** Where a package to install comes from (03 §2.5). */
export type PackageSource =
  | {
      readonly npm: {
        readonly name: string;
        /** An exact version or a range; omitted means `latest`. */
        readonly version?: string;
        /** The sha512 the preview showed; another one stages nothing. */
        readonly integrity?: string;
      };
    }
  /** The bytes of an uploaded `.tgz`. */
  | { readonly tarball: Uint8Array };
