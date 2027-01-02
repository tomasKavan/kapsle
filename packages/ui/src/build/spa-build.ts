/**
 * What the build of the SPA tells the daemon. The build writes the SPA to `dist/spa/` and this, as
 * JSON, to `dist/spa-build.json`, outside the served directory.
 */
export interface SpaBuild {
  /** `sha256-<base64>` of the import map in `index.html`, for the content security policy. */
  readonly importMapHash: string;
}
