import { createHash } from 'node:crypto';

/**
 * The text of the import map's script, exactly as it stands in `index.html` (34-02-03 §6.2).
 *
 * @param urls the URL of each shared library
 */
export function importMapText(urls: Readonly<Record<string, string>>): string {
  return JSON.stringify({ imports: urls });
}

/**
 * The source that allows an inline script in the content security policy (34-02-03 §7).
 *
 * @param text the exact text between the script tags
 * @returns `sha256-<base64>`, without the quotes of the policy
 */
export function inlineScriptHash(text: string): string {
  return `sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}`;
}
