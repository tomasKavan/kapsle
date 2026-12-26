/** The second file of a store, for its sensitive values (10 §7). */
export function secretsPath(path: string): string {
  return `${path.replace(/\.db$/, '')}.secrets.db`;
}
