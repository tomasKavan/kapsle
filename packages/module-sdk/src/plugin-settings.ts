/** `main.plugins` with its defaults filled in, and where the packages are (03 §2.2). */
export type PluginSettings = {
  registry: string;
  locked: boolean;
  packages?: Readonly<Record<string, string>>;
  /** Fixed while the daemon runs (04 §9.1); `system` on Debian only. */
  roots: { builtin: string; system?: string };
  /** The release `main` assembled its plugins with, for `requires.kapsle` (04 §3). */
  kapsleVersion: string;
};
