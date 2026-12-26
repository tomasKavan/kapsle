/** What every address of the extension `id` starts with (33 §7). */
export function extensionPrefix(id: string): `$ext.${string}.` {
  return `$ext.${id}.`;
}
