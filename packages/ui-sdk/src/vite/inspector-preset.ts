import type { Plugin } from 'vite';

/**
 * The Vite preset of an Inspector plugin (34-02-03 §6.1, §6.3). It builds `src/inspector/entry.ts`
 * under Vite's `root` into `dist/inspector/`: `entry.js`, hashed chunks and assets, and one
 * `entry.css`. The shared libraries stay imports.
 *
 * ```ts
 * // vite.config.ts
 * export default defineConfig({ plugins: [inspectorPreset()] });
 * ```
 */
export function inspectorPreset(): Plugin[] {
  throw new Error('NotImplemented: inspectorPreset');
}
