/** Name → npm spec: `main.plugins.packages`, as declared (04 §9.5). */
export type DeclaredPackages = Readonly<Record<string, string>>;

/** Whether a generation is built from the declared packages, or what differs. */
export type BuiltFromPackages =
  | { readonly built: true }
  /** `names`, sorted: each package that is missing, not declared, or not as declared. */
  | { readonly built: false; readonly kind: 'differs'; readonly names: readonly string[] }
  /**
   * `staged.json` or the lock is missing or unreadable. `names`, sorted: every declared package, so
   * none for `{}`; `reason` names the file.
   */
  | {
      readonly built: false;
      readonly kind: 'unreadable';
      readonly names: readonly string[];
      readonly reason: string;
    };

/**
 * The one rule for `sync` and for drift (04 §9.5): the generation passes `checkGeneration`, has
 * exactly the declared names, each `spec` in its `staged.json` is the declared text, and the
 * `integrity` of each `file:` package is the sha512 of the file as it is now. Only reads.
 *
 * @param generation - its directory, or a link to it. When it does not exist, there is no generation
 * yet: every declared package differs, and `{}` is built.
 */
export function builtFromPackages(
  generation: string,
  packages: DeclaredPackages,
): Promise<BuiltFromPackages> {
  return Promise.reject(
    new Error(`NotImplemented: ${generation}, ${String(Object.keys(packages).length)} packages`),
  );
}
