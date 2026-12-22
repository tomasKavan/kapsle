import { describe, expect, it } from 'vitest';

import type { PluginRegistry } from '../../plugin-registry.js';

/** One registry and the two plugins the contract needs in it. */
export interface PluginRegistryHarness {
  readonly registry: PluginRegistry;
  /** A plugin that resolves to an object, and what `locate` says of it. */
  readonly plugin: {
    readonly kind: string;
    readonly id: string;
    readonly package: string;
    readonly version: string;
    readonly root: string;
  };
  /** A plugin whose load fails. */
  readonly failing: { readonly kind: string; readonly id: string };
  /** How many loads the registry has done so far, failed ones too. */
  readonly loads: () => number;
}

/**
 * What every `PluginRegistry` promises (04 §11).
 *
 * @param make a new harness, with nothing loaded, for each case
 */
export function pluginRegistryContract(
  make: () => PluginRegistryHarness | Promise<PluginRegistryHarness>,
): void {
  describe('[04 §11] pluginRegistryContract', () => {
    it('[04 §11] has, list and locate answer from the manifest and load nothing', async () => {
      const { registry, plugin, failing, loads } = await make();

      expect(registry.has(plugin.kind, plugin.id)).toBe(true);
      expect(registry.has(failing.kind, failing.id)).toBe(true);
      expect(registry.list(plugin.kind)).toContain(plugin.id);
      expect(registry.list(failing.kind)).toContain(failing.id);
      expect(registry.locate(plugin.kind, plugin.id)).toEqual({
        package: plugin.package,
        version: plugin.version,
        root: plugin.root,
      });
      expect(loads()).toBe(0);
    });

    it('[04 §11] resolve is memoized: two resolves give the same object', async () => {
      const { registry, plugin, loads } = await make();

      const [first, second] = await Promise.all([
        registry.resolve<object>(plugin.kind, plugin.id),
        registry.resolve<object>(plugin.kind, plugin.id),
      ]);

      expect(second).toBe(first);
      await expect(registry.resolve(plugin.kind, plugin.id)).resolves.toBe(first);
      expect(loads()).toBe(1);
    });

    it('[04 §11] a failed resolve is memoized: the same rejection', async () => {
      const { registry, failing, loads } = await make();
      const rejection = (): Promise<unknown> =>
        registry.resolve(failing.kind, failing.id).then(
          () => expect.unreachable('resolve of a failing plugin fulfilled'),
          (error: unknown) => error,
        );

      const first = await rejection();

      await expect(rejection()).resolves.toBe(first);
      expect(loads()).toBe(1);
    });

    it('[04 §11] an unknown id rejects', async () => {
      const { registry, plugin, loads } = await make();
      const unknown = 'contract.unknown';

      expect(registry.has(plugin.kind, unknown)).toBe(false);
      await expect(registry.resolve(plugin.kind, unknown)).rejects.toThrow();
      expect(loads()).toBe(0);
    });
  });
}
