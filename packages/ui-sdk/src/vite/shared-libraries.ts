/** The name of a library the host shares, a key of the import map (34-02-03 §6.2). */
export type SharedLibrary = 'vue' | 'vue-router' | '@nuxt/ui' | '@kapsle/ui-sdk' | '@kapsle/client';

/** The shared libraries. A plugin imports them by these names and never bundles them. */
export const SHARED_LIBRARIES: readonly SharedLibrary[] = [
  'vue',
  'vue-router',
  '@nuxt/ui',
  '@kapsle/ui-sdk',
  '@kapsle/client',
];
