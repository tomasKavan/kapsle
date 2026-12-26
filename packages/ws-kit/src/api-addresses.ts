import type { ApiAddressDecl } from './api-address-decl.js';
import { extensionPrefix } from './extension-prefix.js';
import type { HostedExtension } from './hosted-extension.js';

/** A declared pattern and the extension that answers it. */
export interface ApiAddressClaim extends HostedExtension {
  readonly decl: ApiAddressDecl;
}

/** The own addresses of an api's extensions (33 §7). */
export interface ApiAddresses {
  find(address: string): ApiAddressClaim | undefined;
}

/** A trailing `.*` matches one or more segments. */
function matches(pattern: string, address: string): boolean {
  if (!pattern.endsWith('.*')) return pattern === address;
  const prefix = pattern.slice(0, -1);
  return address.length > prefix.length && address.startsWith(prefix);
}

/**
 * Collects the addresses of the extensions.
 *
 * @throws Error when an id is in the list twice, a pattern is outside its extension's prefix or two
 *   patterns overlap (33 §7)
 */
export function createApiAddresses(extensions: readonly HostedExtension[]): ApiAddresses {
  const ids = new Set<string>();
  const claims: ApiAddressClaim[] = [];
  for (const { id, extension } of extensions) {
    if (ids.has(id)) throw new Error(`extension '${id}' is in the list twice`);
    ids.add(id);
    for (const decl of extension.apiAddresses ?? []) {
      const { pattern } = decl;
      if (!pattern.startsWith(extensionPrefix(id))) {
        throw new Error(`address '${pattern}' is outside the prefix of extension '${id}'`);
      }
      const taken = claims.find(
        (other) => matches(other.decl.pattern, pattern) || matches(pattern, other.decl.pattern),
      );
      if (taken !== undefined) {
        throw new Error(
          `addresses '${taken.decl.pattern}' and '${pattern}' of extension '${id}' overlap`,
        );
      }
      claims.push({ id, extension, decl });
    }
  }
  return { find: (address) => claims.find(({ decl }) => matches(decl.pattern, address)) };
}
