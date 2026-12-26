import type { Issue } from '@kapsle/client';
import type { EntryView } from './entry-view.js';
import type { ReloadProgress } from './reload-progress.js';

/** The `config` reading of the `main` driver (03 §2.3). */
export type ConfigReading = {
  mode: 'static' | 'dynamic';
  /** The dynamic file's revision; 0 without one. */
  revision: number;
  drivers: Record<string, EntryView>;
  apis: Record<string, EntryView>;
  issues: readonly Issue[];
  /** The last or the running apply or reload. */
  reload?: ReloadProgress;
};
